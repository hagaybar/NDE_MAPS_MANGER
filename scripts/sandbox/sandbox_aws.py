#!/usr/bin/env python3
"""Build or remove the practice copy (sandbox) of Primo Maps in Amazon.

Issue 294, parts 3 and 4 of issue 282. It follows docs/sandbox/live-blueprint.md
item by item. Run it through the two wrappers next to it:

    AWS_PROFILE=<your profile> scripts/sandbox/build-sandbox.sh --dry-run --admin-email <you>
    AWS_PROFILE=<your profile> scripts/sandbox/build-sandbox.sh --admin-email <you>
    AWS_PROFILE=<your profile> scripts/sandbox/remove-sandbox.sh [--dry-run]

SAFETY
- Builds only new things named for the copy (primo-maps-sb-...). Every command
  that changes Amazon passes one check first: it must be aimed at something
  named for the copy (or found or made by this run under such a name), and its
  text must not contain any live name or id. Otherwise the script stops before
  sending it.
- Never changes or deletes what already exists. Run again, it finds what is
  already built and adds only what is missing.
- --dry-run only reads; it prints what it would create or delete.
- The removal asks before each piece and deletes only copy-named things.
- Prints no secret and no account number. The login app has no secret.

Needs: aws (version 2) and python3 (no extra packages).
"""
import argparse
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.parse
import zipfile

REGION = 'us-east-1'
PREFIX = 'primo-maps-sb-'
BUCKET_PREFIX = PREFIX + 'assets-'
OAC_NAME = PREFIX + 'oac'
DIST_COMMENT = PREFIX + 'cache'
POOL_NAME = PREFIX + 'users'
CLIENT_NAME = PREFIX + 'spa-client'
DOMAIN_PREFIX = PREFIX + 'auth-'
ROLE_NAME = PREFIX + 'lambda-role'
ROLE_POLICY = PREFIX + 'access'
API_NAME = PREFIX + 'api'
PERMISSION_ID = PREFIX + 'apigw'
STAGE = 'prod'
UNPUBLISHED = 'build-sandbox.sh: changes not yet published'
PUBLISHED = 'build-sandbox.sh: published'
# The live functions' Node version first; the next one only if Amazon no longer
# accepts the live one for new functions.
RUNTIMES = ['nodejs20.x', 'nodejs22.x']
LOG_DAYS = 30
CACHE_POLICY = '658327ea-f89d-4fab-a63d-7e88639e58f6'    # Managed-CachingOptimized
HEADERS_POLICY = '5cc3b908-e619-4b99-88e5-2cf7f45965bd'  # Managed-CORS-With-Preflight

# Live names and ids, each already public in the repo (the blueprint and the two
# settings files). A command that changes Amazon and contains any of these is refused.
LIVE_VALUES = [
    'tau-cenlib-primo-assets-hagay-3602', 'E5SR0E5GM5GSB', 'd3h8i7y9p8lyw7', 'tt3xt4tr09',
    'us-east-1_g9q5cPhVg', 'primo-maps-users', 'primo-maps-auth', 'primo-maps-lambda-role',
    'PrimoMapsAdmin', '2m6raenl0h66uvb8se2crnqibu', 'primo-maps-spa-client', 'primo-maps-web-client',
]
# Any live server function: the live prefix not followed by the copy's "sb-".
LIVE_FUNCTION = re.compile(r'function:primo-maps-(?!sb-)')

# name -> (memory MB, time limit s), as live (blueprint, "Server functions").
FUNCTIONS = {
    'applyReconcileToStaging': (128, 30), 'clearStaging': (128, 30), 'createUser': (256, 30),
    'deleteSvg': (128, 10), 'deleteUser': (256, 30), 'getCsv': (128, 10),
    'getStagingStatus': (128, 30), 'getVersion': (128, 30), 'listSvg': (128, 10),
    'listUsers': (256, 30), 'listVersionsCsv': (128, 30), 'listVersionsSvg': (128, 30),
    'promoteStaging': (128, 30), 'putCsv': (128, 30), 'resetUserPassword': (256, 30),
    'restoreVersion': (256, 30), 'updateUser': (256, 30), 'uploadStagingSvg': (128, 30),
    'uploadSvg': (128, 10), 'validateStaging': (128, 30),
}

# (path, method, function), as live (blueprint, "Routes").
ROUTES = [
    ('/api/csv', 'GET', 'getCsv'), ('/api/csv', 'PUT', 'putCsv'),
    ('/api/svg', 'GET', 'listSvg'), ('/api/svg', 'POST', 'uploadSvg'), ('/api/svg', 'DELETE', 'deleteSvg'),
    ('/api/versions/csv', 'GET', 'listVersionsCsv'), ('/api/versions/svg', 'GET', 'listVersionsSvg'),
    ('/api/versions/csv/{versionId}', 'GET', 'getVersion'),
    ('/api/versions/csv/{versionId}/restore', 'POST', 'restoreVersion'),
    ('/api/users', 'GET', 'listUsers'), ('/api/users', 'POST', 'createUser'),
    ('/api/users/{username}', 'PUT', 'updateUser'), ('/api/users/{username}', 'DELETE', 'deleteUser'),
    ('/api/users/{username}/reset-password', 'POST', 'resetUserPassword'),
    ('/api/staging/upload', 'POST', 'uploadStagingSvg'), ('/api/staging/validate', 'POST', 'validateStaging'),
    ('/api/staging/reconcile', 'POST', 'applyReconcileToStaging'),
    ('/api/staging/promote', 'POST', 'promoteStaging'), ('/api/staging/clear', 'POST', 'clearStaging'),
    ('/api/staging/status', 'GET', 'getStagingStatus'),
]

COGNITO_ACTIONS = [  # the nine the live role has, on the copy's pool only
    'AdminCreateUser', 'AdminDeleteUser', 'AdminDisableUser', 'AdminEnableUser', 'AdminGetUser',
    'AdminResetUserPassword', 'AdminSetUserPassword', 'AdminUpdateUserAttributes', 'ListUsers',
]

OPTIONS_HEADERS = 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'

# The code the copy's functions hold until the real code is deployed (the next
# issue). It answers every call with a readable "not deployed yet".
PLACEHOLDER = """export const handler = async () => ({
  statusCode: 503,
  headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
  body: JSON.stringify({ success: false, error: 'The practice copy is built, but its code is not deployed yet.' }),
});
"""

NEW = '<made on creation>'


class AwsError(Exception):
    def __init__(self, svc, op, stderr):
        m = re.search(r'An error occurred \(([A-Za-z0-9.]+)\)', stderr or '')
        self.code = m.group(1) if m else ''
        text = hide_account((stderr or '').strip())[:500]
        super().__init__(f'aws {svc} {op} failed: {text}')


def hide_account(text):
    """Account numbers (12 digits) never reach the screen, so pasted output never carries one."""
    return re.sub(r'\b\d{12}\b', '<account>', str(text))


class SafetyError(Exception):
    pass


class StopError(Exception):
    pass


def run_aws(argv):
    env = dict(os.environ, AWS_PAGER='')
    p = subprocess.run(argv, capture_output=True, text=True, env=env)
    return p.returncode, p.stdout, p.stderr


class Aws:
    """Every call to Amazon goes through here. write() checks safety first."""

    def __init__(self, runner, dry, out):
        self.runner = runner
        self.dry = dry
        self.out = out
        self.ours = set()  # names and ids of the copy, found or made by this run

    def _argv(self, svc, op, params):
        argv = ['aws', svc, op]
        for pos in params.get('_pos', []):
            argv.append(pos)
        argv += ['--region', REGION, '--output', 'json']
        for k, v in params.items():
            if k == '_pos':
                continue
            if v is True:
                argv.append('--' + k)
            elif isinstance(v, (dict, list)):
                argv += ['--' + k, json.dumps(v)]
            else:
                argv += ['--' + k, str(v)]
        return argv

    def _run(self, svc, op, params):
        code, stdout, stderr = self.runner(self._argv(svc, op, params))
        if code != 0:
            raise AwsError(svc, op, stderr)
        return json.loads(stdout) if stdout.strip() else {}

    def read(self, svc, op, params=None):
        return self._run(svc, op, params or {})

    def read_all(self, svc, op, params, key, token_in, token_out):
        """Every page of a list (passing a page size turns off the aws command's own paging)."""
        items, token = [], None
        while True:
            page = dict(params)
            if token:
                page[token_in] = token
            res = self.read(svc, op, page)
            items += res.get(key, []) or []
            token = res.get(token_out)
            if not token:
                return items

    def read_or_none(self, svc, op, params, *missing_codes):
        try:
            return self.read(svc, op, params)
        except AwsError as e:
            if e.code in missing_codes:
                return None
            raise

    def check(self, target, params):
        named = str(target).startswith(PREFIX) or str(target).startswith('/aws/lambda/' + PREFIX)
        if not (named or target in self.ours):
            raise SafetyError(f'refused: "{target}" is not named for the practice copy')
        text = json.dumps(params)
        for live in LIVE_VALUES:
            if live in text:
                raise SafetyError(f'refused: a command for "{target}" mentions the live "{live}"')
        if LIVE_FUNCTION.search(text):
            raise SafetyError(f'refused: a command for "{target}" names a live server function')

    def write(self, svc, op, target, params):
        """A command that changes Amazon. In practice mode, nothing is sent."""
        self.check(target, params)
        if self.dry:
            return None
        return self._run(svc, op, params)


def account_arns(acct):
    return {
        'logs': f'arn:aws:logs:{REGION}:{acct}:log-group:/aws/lambda/{PREFIX}*',
        'lambda': lambda name: f'arn:aws:lambda:{REGION}:{acct}:function:{PREFIX}{name}',
    }


def one(items, what):
    """The single copy-named match, or None. Amazon allows two with one name; that stops the build."""
    if len(items) > 1:
        raise StopError(f'more than one {what} in Amazon. This can happen when a reply from Amazon was lost '
                        f'during an earlier run. Remove the extra one (remove-sandbox.sh), then build again.')
    return items[0] if items else None


def stale(piece, why):
    return StopError(f'{piece} already exists but {why}. A removal was probably left half done: '
                     f'run remove-sandbox.sh, delete {piece}, then build again. Nothing more was changed.')


class Builder:
    def __init__(self, aws, out, sleep, new_suffix, admin_email, resend_invite=False):
        self.resend_invite = resend_invite
        self.aws = aws
        self.out = out
        self.sleep = sleep
        self.new_suffix = new_suffix
        self.admin_email = admin_email
        self.made = 0
        self.runtime = 0  # index into RUNTIMES

    # ---- reporting ------------------------------------------------------
    def new(self, what):
        self.made += 1
        self.out(('  would create: ' if self.aws.dry else '  created: ') + what)

    def have(self, what):
        self.out('  already there: ' + what)

    def section(self, title):
        self.out('')
        self.out(title)

    # ---- steps ----------------------------------------------------------
    def run(self):
        aws = self.aws
        self.out('Practice mode: nothing will be created.' if aws.dry else 'Building the practice copy.')
        self.acct = aws.read('sts', 'get-caller-identity')['Account']
        self.find_bucket()
        self.check_cache()   # read only: stop before anything is made if the cache is stale
        self.make_bucket()   # Amazon makes a cache only for a bucket that exists
        self.cache()
        self.logins()
        self.role()
        self.logs()
        self.functions()
        self.server_address()
        self.bucket_policy()
        self.summary()

    def find_bucket(self):
        aws = self.aws
        names = [b['Name'] for b in aws.read('s3api', 'list-buckets').get('Buckets', [])
                 if b['Name'].startswith(BUCKET_PREFIX)]
        if len(names) > 1:
            raise StopError(f'more than one storage bucket named for the copy: {", ".join(names)}. '
                            'Remove the extra one first.')
        if names:
            self.bucket_name, self.bucket_new = names[0], False
        else:
            self.bucket_name, self.bucket_new = BUCKET_PREFIX + self.new_suffix(), True
        aws.ours.add(self.bucket_name)
        self.suffix = self.bucket_name[len(BUCKET_PREFIX):]

    def make_bucket(self):
        aws = self.aws
        self.section('Storage')
        if not self.bucket_new:
            self.have(self.bucket_name)
        else:
            aws.write('s3api', 'create-bucket', self.bucket_name, {'bucket': self.bucket_name})
            self.new(self.bucket_name + ' (no CORS rule, versioning off, Amazon-managed encryption)')
        b = {'bucket': self.bucket_name}
        have = None if self.bucket_new else aws.read_or_none(
            's3api', 'get-bucket-lifecycle-configuration', b, 'NoSuchLifecycleConfiguration')
        if have is None:
            aws.write('s3api', 'put-bucket-lifecycle-configuration', self.bucket_name, dict(b, **{
                'lifecycle-configuration': {'Rules': [{
                    'ID': 'expire-staging-after-7-days', 'Filter': {'Prefix': 'staging/'},
                    'Status': 'Enabled', 'Expiration': {'Days': 7}}]}}))
            self.new('rule: files under staging/ are deleted after 7 days')
        else:
            self.have('rule for staging/')

    def check_cache(self):
        aws = self.aws
        oacs = aws.read('cloudfront', 'list-origin-access-controls').get(
            'OriginAccessControlList', {}).get('Items', []) or []
        self.oac = one([o for o in oacs if o['Name'] == OAC_NAME], f'cache access setting named {OAC_NAME}')
        dists = aws.read('cloudfront', 'list-distributions').get('DistributionList', {}).get('Items', []) or []
        dist = one([d for d in dists if d.get('Comment') == DIST_COMMENT], f'cache named {DIST_COMMENT}')
        if dist:
            if not dist.get('Enabled', True):
                raise stale(DIST_COMMENT, 'is switched off')
            origins = [o.get('DomainName') for o in (dist.get('Origins') or {}).get('Items', []) or []]
            if f'{self.bucket_name}.s3.{REGION}.amazonaws.com' not in origins:
                raise stale(DIST_COMMENT, f'reads from another storage bucket, not {self.bucket_name}')
        self.dist = dist

    def cache(self):
        aws = self.aws
        self.section('Cache and public address')
        oac = self.oac
        if oac:
            self.oac_id = oac['Id']
            self.have(OAC_NAME)
        else:
            res = aws.write('cloudfront', 'create-origin-access-control', OAC_NAME, {
                'origin-access-control-config': {
                    'Name': OAC_NAME, 'Description': 'Primo Maps practice copy',
                    'SigningProtocol': 'sigv4', 'SigningBehavior': 'always',
                    'OriginAccessControlOriginType': 's3'}})
            self.oac_id = res['OriginAccessControl']['Id'] if res else NEW
            self.new(OAC_NAME + ' (the cache signs every request to storage)')
        aws.ours.add(self.oac_id)

        dist = self.dist
        if dist:
            self.dist_id, self.dist_domain, self.dist_arn = dist['Id'], dist['DomainName'], dist['ARN']
            self.have(f'{DIST_COMMENT} ({self.dist_domain})')
        else:
            origin_id = PREFIX + 's3'
            config = {
                'CallerReference': f'{PREFIX}{self.suffix}-{secrets.token_hex(4)}',
                'Comment': DIST_COMMENT,
                'Enabled': True,
                'PriceClass': 'PriceClass_All',
                'HttpVersion': 'http2',
                'IsIPV6Enabled': True,
                'DefaultRootObject': '',
                'Origins': {'Quantity': 1, 'Items': [{
                    'Id': origin_id,
                    'DomainName': f'{self.bucket_name}.s3.{REGION}.amazonaws.com',
                    'OriginPath': '',
                    'CustomHeaders': {'Quantity': 0},
                    'S3OriginConfig': {'OriginAccessIdentity': ''},
                    'OriginAccessControlId': self.oac_id,
                    'ConnectionAttempts': 3, 'ConnectionTimeout': 10,
                    'OriginShield': {'Enabled': False}}]},
                'DefaultCacheBehavior': {
                    'TargetOriginId': origin_id,
                    'ViewerProtocolPolicy': 'redirect-to-https',
                    'AllowedMethods': {'Quantity': 3, 'Items': ['GET', 'HEAD', 'OPTIONS'],
                                       'CachedMethods': {'Quantity': 2, 'Items': ['GET', 'HEAD']}},
                    'Compress': True,
                    'CachePolicyId': CACHE_POLICY,
                    'ResponseHeadersPolicyId': HEADERS_POLICY},
                'ViewerCertificate': {'CloudFrontDefaultCertificate': True},
                'Restrictions': {'GeoRestriction': {'RestrictionType': 'none', 'Quantity': 0}},
            }
            res = aws.write('cloudfront', 'create-distribution', DIST_COMMENT, {'distribution-config': config})
            if res:
                d = res['Distribution']
                self.dist_id, self.dist_domain, self.dist_arn = d['Id'], d['DomainName'], d['ARN']
            else:
                self.dist_id, self.dist_domain, self.dist_arn = NEW, '<new address>.cloudfront.net', NEW
            self.new(f'{DIST_COMMENT}: HTTPS only, the live cache and CORS policies, no web firewall')
        aws.ours.add(self.dist_id)
        self.public_url = f'https://{self.dist_domain}'
        self.redirect = f'{self.public_url}/admin/index.html'

    def logins(self):
        aws = self.aws
        self.section('Logins')
        pools = aws.read_all('cognito-idp', 'list-user-pools', {'max-results': 60}, 'UserPools', 'next-token', 'NextToken')
        pool = one([p for p in pools if p['Name'] == POOL_NAME], f'login pool named {POOL_NAME}')
        pool_new = pool is None
        if pool:
            self.pool_id = pool['Id']
            self.have(POOL_NAME)
        else:
            res = aws.write('cognito-idp', 'create-user-pool', POOL_NAME, {
                'pool-name': POOL_NAME,
                'policies': {'PasswordPolicy': {
                    'MinimumLength': 8, 'RequireUppercase': False, 'RequireLowercase': False,
                    'RequireNumbers': True, 'RequireSymbols': False, 'TemporaryPasswordValidityDays': 7}},
                'username-attributes': ['email'],
                # Amazon's recommended setting; it cannot be changed once the pool exists.
                'username-configuration': {'CaseSensitive': False},
                'auto-verified-attributes': ['email'],
                'mfa-configuration': 'OFF',
                'admin-create-user-config': {
                    'AllowAdminCreateUserOnly': True,
                    'InviteMessageTemplate': {
                        'EmailSubject': 'Primo Maps practice copy - your test account',
                        'EmailMessage': 'Your test account for the Primo Maps practice copy. '
                                        'Username: {username}. Temporary password: {####}. '
                                        'You will choose a new password at first sign-in.'}},
                'account-recovery-setting': {'RecoveryMechanisms': [{'Priority': 1, 'Name': 'verified_email'}]},
                'email-configuration': {'EmailSendingAccount': 'COGNITO_DEFAULT'},
                'schema': [
                    {'Name': 'role', 'AttributeDataType': 'String', 'Mutable': True,
                     'StringAttributeConstraints': {'MinLength': '0', 'MaxLength': '2048'}},
                    {'Name': 'allowedRanges', 'AttributeDataType': 'String', 'Mutable': True,
                     'StringAttributeConstraints': {'MinLength': '0', 'MaxLength': '2048'}}],
                'deletion-protection': 'INACTIVE',
            })
            self.pool_id = res['UserPool']['Id'] if res else NEW
            self.new(POOL_NAME + ' (email sign-in, admin-made accounts, roles in custom:role)')
        aws.ours.add(self.pool_id)
        self.pool_arn = f'arn:aws:cognito-idp:{REGION}:{self.acct}:userpool/{self.pool_id}'
        p = {'user-pool-id': self.pool_id}

        clients = [] if pool_new else aws.read_all('cognito-idp', 'list-user-pool-clients', dict(p, **{'max-results': 60}),
                                                   'UserPoolClients', 'next-token', 'NextToken')
        client = one([c for c in clients if c['ClientName'] == CLIENT_NAME], f'login app named {CLIENT_NAME}')
        if client:
            self.client_id = client['ClientId']
            if self.dist_id != NEW:
                got = aws.read('cognito-idp', 'describe-user-pool-client', dict(p, **{'client-id': self.client_id}))
                if self.redirect not in (got['UserPoolClient'].get('CallbackURLs') or []):
                    raise stale(CLIENT_NAME, f'returns to another address, not {self.redirect}')
            self.have(CLIENT_NAME)
        else:
            res = aws.write('cognito-idp', 'create-user-pool-client', CLIENT_NAME, dict(p, **{
                'client-name': CLIENT_NAME,
                'no-generate-secret': True,
                'explicit-auth-flows': ['ALLOW_REFRESH_TOKEN_AUTH', 'ALLOW_USER_SRP_AUTH'],
                'supported-identity-providers': ['COGNITO'],
                'callback-urls': [self.redirect],
                'logout-urls': [self.redirect],
                'allowed-o-auth-flows': ['code'],
                'allowed-o-auth-scopes': ['email', 'openid', 'profile'],
                'allowed-o-auth-flows-user-pool-client': True,
                'refresh-token-validity': 30,
                'enable-token-revocation': True,
            }))
            self.client_id = res['UserPoolClient']['ClientId'] if res else NEW
            self.new(f'{CLIENT_NAME} (no secret; return address {self.redirect})')

        current = None if pool_new else aws.read('cognito-idp', 'describe-user-pool', p)['UserPool'].get('Domain')
        if current:
            self.domain = current
            self.have(f'sign-in page {current}')
        else:
            self.domain = DOMAIN_PREFIX + self.suffix
            for attempt in range(4):
                try:
                    aws.write('cognito-idp', 'create-user-pool-domain', self.domain, dict(p, domain=self.domain))
                    break
                except AwsError as e:
                    taken = e.code == 'InvalidParameterException' and re.search(r'domain', str(e), re.I)
                    if not taken or attempt == 3:
                        raise
                    self.out(f'  sign-in page name {self.domain} is taken; trying another')
                    self.domain = DOMAIN_PREFIX + secrets.token_hex(3)
            self.new(f'sign-in page {self.domain}')
        self.hosted_ui = f'https://{self.domain}.auth.{REGION}.amazoncognito.com'

        if not self.admin_email:
            self.out('  no --admin-email given: no admin test account made')
        else:
            u = dict(p, username=self.admin_email)
            exists = (not pool_new) and aws.read_or_none('cognito-idp', 'admin-get-user', u, 'UserNotFoundException')
            if exists and exists.get('UserStatus') == 'FORCE_CHANGE_PASSWORD':
                if self.resend_invite:
                    aws.write('cognito-idp', 'admin-create-user', self.pool_id,
                              dict(u, **{'message-action': 'RESEND', 'desired-delivery-mediums': ['EMAIL']}))
                    self.new('a new invite for the admin test account (Amazon emails a new temporary password)')
                else:
                    self.out('  the admin test account is waiting for its first sign-in. A temporary password '
                             'lasts 7 days; run again with --resend-invite to get a new one.')
            elif exists:
                self.have('an admin test account for the email you gave')
            else:
                aws.write('cognito-idp', 'admin-create-user', self.pool_id, dict(u, **{
                    'user-attributes': [{'Name': 'email', 'Value': self.admin_email},
                                        {'Name': 'email_verified', 'Value': 'true'},
                                        {'Name': 'custom:role', 'Value': 'admin'}],
                    'desired-delivery-mediums': ['EMAIL']}))
                self.new('an admin test account for the email you gave (Amazon emails a temporary password)')

    def role(self):
        aws = self.aws
        self.section('Permission role')
        r = {'role-name': ROLE_NAME}
        role = aws.read_or_none('iam', 'get-role', r, 'NoSuchEntity')
        if role:
            self.role_arn = role['Role']['Arn']
            self.have(ROLE_NAME)
        else:
            res = aws.write('iam', 'create-role', ROLE_NAME, dict(r, **{
                'assume-role-policy-document': {'Version': '2012-10-17', 'Statement': [{
                    'Effect': 'Allow', 'Principal': {'Service': 'lambda.amazonaws.com'},
                    'Action': 'sts:AssumeRole'}]},
                'description': 'Primo Maps practice copy: reaches only the copy'}))
            self.role_arn = res['Role']['Arn'] if res else f'arn:aws:iam::{self.acct}:role/{ROLE_NAME}'
            self.new(ROLE_NAME)
        has = role and aws.read_or_none('iam', 'get-role-policy', dict(r, **{'policy-name': ROLE_POLICY}),
                                        'NoSuchEntity')
        if has:
            doc = has['PolicyDocument']
            text = urllib.parse.unquote(doc) if isinstance(doc, str) else json.dumps(doc)
            for need in (f'arn:aws:s3:::{self.bucket_name}/*', self.dist_arn, self.pool_arn):
                if NEW not in need and need not in text:
                    raise stale(ROLE_POLICY, f'does not name {need}')
            self.have(f'{ROLE_POLICY} (what the role may touch)')
            return
        logs = account_arns(self.acct)['logs']
        doc = {'Version': '2012-10-17', 'Statement': [
            {'Sid': 'Logs', 'Effect': 'Allow',
             'Action': ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
             'Resource': [logs, logs + ':*']},
            {'Sid': 'Storage', 'Effect': 'Allow',
             'Action': ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
             'Resource': f'arn:aws:s3:::{self.bucket_name}/*'},
            {'Sid': 'StorageList', 'Effect': 'Allow', 'Action': ['s3:ListBucket'],
             'Resource': f'arn:aws:s3:::{self.bucket_name}'},
            {'Sid': 'Cache', 'Effect': 'Allow',
             'Action': ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
             'Resource': self.dist_arn},
            {'Sid': 'Logins', 'Effect': 'Allow',
             'Action': ['cognito-idp:' + a for a in COGNITO_ACTIONS], 'Resource': self.pool_arn},
        ]}
        aws.write('iam', 'put-role-policy', ROLE_NAME, dict(r, **{'policy-name': ROLE_POLICY, 'policy-document': doc}))
        self.new(f'{ROLE_POLICY}: only the copy\'s storage, cache, login pool and logs')

    def logs(self):
        aws = self.aws
        self.section(f'Logs (kept {LOG_DAYS} days)')
        groups = {g['logGroupName']: g.get('retentionInDays') for g in aws.read(
            'logs', 'describe-log-groups', {'log-group-name-prefix': '/aws/lambda/' + PREFIX}).get('logGroups', [])}
        made, kept = 0, 0
        for name in FUNCTIONS:
            group = f'/aws/lambda/{PREFIX}{name}'
            if group not in groups:
                aws.write('logs', 'create-log-group', group, {'log-group-name': group})
                made += 1
            if not groups.get(group):
                aws.write('logs', 'put-retention-policy', group,
                          {'log-group-name': group, 'retention-in-days': LOG_DAYS})
                kept += 1
        if made or kept:
            self.new(f'{made} log groups, {kept} set to keep logs {LOG_DAYS} days')
        else:
            self.have(f'{len(FUNCTIONS)} log groups')

    def functions(self):
        aws = self.aws
        self.section('Server functions')
        self.fn_new = set()
        with tempfile.TemporaryDirectory() as tmp:
            for name, (memory, timeout) in FUNCTIONS.items():
                fn = PREFIX + name
                have = aws.read_or_none('lambda', 'get-function', {'function-name': fn}, 'ResourceNotFoundException')
                if have:
                    env = ((have.get('Configuration') or {}).get('Environment') or {}).get('Variables') or {}
                    if self.client_id != NEW and env.get('COGNITO_CLIENT_ID') != self.client_id:
                        raise stale(fn, 'holds another login app id')
                    continue
                zpath = os.path.join(tmp, name + '.zip')
                with zipfile.ZipFile(zpath, 'w') as z:
                    z.writestr(name + '.mjs', PLACEHOLDER)
                env = {'COGNITO_CLIENT_ID': self.client_id}
                if name == 'putCsv':
                    env['BUNDLE_INVARIANT_ENABLED'] = 'true'
                params = {
                    'function-name': fn, 'runtime': RUNTIMES[self.runtime], 'architectures': ['x86_64'],
                    'role': self.role_arn, 'handler': name + '.handler',
                    'memory-size': memory, 'timeout': timeout,
                    'zip-file': 'fileb://' + zpath, 'environment': {'Variables': env}}
                waits = 0
                while True:
                    try:
                        aws.write('lambda', 'create-function', fn, params)
                        break
                    except AwsError as e:
                        old = re.search(r'runtime parameter of \S+ is no longer supported', str(e), re.I)
                        if old and self.runtime + 1 < len(RUNTIMES):
                            self.runtime += 1
                            params['runtime'] = RUNTIMES[self.runtime]
                            self.out(f'  Amazon no longer accepts {RUNTIMES[self.runtime - 1]} for new functions: '
                                     f'using {RUNTIMES[self.runtime]} (live still runs {RUNTIMES[0]})')
                            continue
                        # A new role takes a few seconds before functions may use it.
                        if (not old and e.code == 'InvalidParameterValueException'
                                and re.search(r'role', str(e), re.I) and waits < 6):
                            waits += 1
                            self.sleep(10)
                            continue
                        raise
                self.fn_new.add(name)
                self.new(f'{fn} ({memory} MB, {timeout} s, {params["runtime"]}; placeholder code until the deploy)')
        if not self.fn_new:
            self.have(f'all {len(FUNCTIONS)} functions')

    def server_address(self):
        aws = self.aws
        self.section('Server address')
        changed = False
        apis = aws.read_all('apigateway', 'get-rest-apis', {'limit': 500}, 'items', 'position', 'position')
        api = one([a for a in apis if a['name'] == API_NAME], f'server address named {API_NAME}')
        if api:
            self.api_id = api['id']
            resources = aws.read_all('apigateway', 'get-resources',
                                     {'rest-api-id': self.api_id, 'embed': 'methods', 'limit': 500},
                                     'items', 'position', 'position')
            self.have(API_NAME)
        else:
            res = aws.write('apigateway', 'create-rest-api', API_NAME, {
                'name': API_NAME, 'description': 'Primo Maps practice copy',
                'endpoint-configuration': {'types': ['REGIONAL']}})
            self.api_id = res['id'] if res else NEW
            resources = [{'id': res['rootResourceId'] if res else NEW + '/', 'path': '/'}]
            self.new(API_NAME + ' (regional, stage prod)')
            changed = True
        aws.ours.add(self.api_id)
        by_path = {r['path']: r for r in resources}
        for r in resources:
            aws.ours.add(r['id'])
        a = {'rest-api-id': self.api_id}
        lam = account_arns(self.acct)['lambda']
        # The stage's description says whether it holds every change made so far. A run that changes
        # a route marks it first, so a run that stops before publishing is published by the next.
        stages = {} if self.api_id == NEW else {st['stageName']: st.get('description', '') for st in aws.read(
            'apigateway', 'get-stages', a).get('item', [])}
        self.stage_exists = STAGE in stages
        self.stage_pending = stages.get(STAGE) == UNPUBLISHED
        self.marked = False

        paths = sorted({p for p, _, _ in ROUTES}, key=lambda s: s.count('/'))
        for path in paths:
            parts = path.strip('/').split('/')
            for i in range(1, len(parts) + 1):
                sub = '/' + '/'.join(parts[:i])
                if sub in by_path:
                    continue
                parent = by_path['/' + '/'.join(parts[:i - 1]) if i > 1 else '/']
                res = self.api_write('apigateway', 'create-resource', parent['id'],
                                dict(a, **{'parent-id': parent['id'], 'path-part': parts[i - 1]}))
                rid = res['id'] if res else f'{NEW}{sub}'
                aws.ours.add(rid)
                by_path[sub] = {'id': rid, 'path': sub}
                changed = True
            node = by_path[path]
            methods = node.get('resourceMethods') or {}
            m = dict(a, **{'resource-id': node['id']})
            for p, verb, fn in ROUTES:
                if p != path:
                    continue
                have = methods.get(verb) or {}
                if not have:
                    self.api_write('apigateway', 'put-method', node['id'],
                              dict(m, **{'http-method': verb, 'authorization-type': 'NONE'}))
                if not have.get('methodIntegration'):
                    self.api_write('apigateway', 'put-integration', node['id'], dict(m, **{
                        'http-method': verb, 'type': 'AWS_PROXY', 'integration-http-method': 'POST',
                        'uri': f'arn:aws:apigateway:{REGION}:lambda:path/2015-03-31/functions/{lam(fn)}/invocations'}))
                    self.new(f'{verb} {path} -> {PREFIX}{fn}')
                    changed = True
            changed |= self.options(m, node, path, methods.get('OPTIONS') or {})

        for kind in ('DEFAULT_4XX', 'DEFAULT_5XX', 'INTEGRATION_TIMEOUT'):
            current = None if self.api_id == NEW else aws.read(
                'apigateway', 'get-gateway-response', dict(a, **{'response-type': kind}))
            if current and not current.get('defaultResponse'):
                continue
            self.api_write('apigateway', 'put-gateway-response', self.api_id, dict(a, **{
                'response-type': kind,
                'response-parameters': {'gatewayresponse.header.Access-Control-Allow-Origin': "'*'"}}))
            self.new(f'CORS header on {kind} error replies')
            changed = True

        self.permissions(lam)

        if changed or not self.stage_exists or self.stage_pending:
            aws.write('apigateway', 'create-deployment', self.api_id, dict(a, **{
                'stage-name': STAGE, 'description': 'build-sandbox.sh'}))
            self.set_stage(PUBLISHED)
            self.new(f'stage {STAGE} published with the routes above')
        self.api_url = f'https://{self.api_id}.execute-api.{REGION}.amazonaws.com/{STAGE}'

    def set_stage(self, text):
        self.aws.write('apigateway', 'update-stage', self.api_id, {
            'rest-api-id': self.api_id, 'stage-name': STAGE,
            'patch-operations': [{'op': 'replace', 'path': '/description', 'value': text}]})

    def api_write(self, svc, op, target, params):
        if self.stage_exists and not self.stage_pending and not self.marked:
            self.set_stage(UNPUBLISHED)
            self.marked = True
        return self.aws.write(svc, op, target, params)

    def options(self, m, node, path, have):
        aws = self.aws
        verbs = ','.join([v for p, v, _ in ROUTES if p == path] + ['OPTIONS'])
        changed = False
        o = dict(m, **{'http-method': 'OPTIONS'})
        if not have:
            self.api_write('apigateway', 'put-method', node['id'], dict(o, **{'authorization-type': 'NONE'}))
            changed = True
        if '200' not in (have.get('methodResponses') or {}):
            self.api_write('apigateway', 'put-method-response', node['id'], dict(o, **{
                'status-code': '200', 'response-parameters': {
                    'method.response.header.Access-Control-Allow-Headers': False,
                    'method.response.header.Access-Control-Allow-Methods': False,
                    'method.response.header.Access-Control-Allow-Origin': False}}))
            changed = True
        integ = have.get('methodIntegration') or {}
        if not integ:
            self.api_write('apigateway', 'put-integration', node['id'], dict(o, **{
                'type': 'MOCK', 'request-templates': {'application/json': '{"statusCode": 200}'}}))
            changed = True
        if '200' not in (integ.get('integrationResponses') or {}):
            self.api_write('apigateway', 'put-integration-response', node['id'], dict(o, **{
                'status-code': '200', 'response-parameters': {
                    'method.response.header.Access-Control-Allow-Headers': f"'{OPTIONS_HEADERS}'",
                    'method.response.header.Access-Control-Allow-Methods': f"'{verbs}'",
                    'method.response.header.Access-Control-Allow-Origin': "'*'"}}))
            changed = True
        if changed:
            self.new(f'OPTIONS {path} (browser pre-check, answers with CORS)')
        return changed

    def permissions(self, lam):
        aws = self.aws
        for path, verb, fn in ROUTES:
            name = PREFIX + fn
            stmts = []
            if fn not in self.fn_new:
                pol = aws.read_or_none('lambda', 'get-policy', {'function-name': name}, 'ResourceNotFoundException')
                stmts = json.loads(pol['Policy'])['Statement'] if pol else []
            source = (f'arn:aws:execute-api:{REGION}:{self.acct}:{self.api_id}/*/{verb}'
                      + re.sub(r'\{\w+\}', '*', path))
            mine = [s for s in stmts if s.get('Sid') == PERMISSION_ID]
            if mine:
                got = ((mine[0].get('Condition') or {}).get('ArnLike') or {}).get('AWS:SourceArn') or mine[0].get('SourceArn')
                if got != source and self.api_id != NEW:
                    raise stale(name, 'may be called only by another server address')
                continue
            aws.write('lambda', 'add-permission', name, {
                'function-name': name, 'statement-id': PERMISSION_ID, 'action': 'lambda:InvokeFunction',
                'principal': 'apigateway.amazonaws.com', 'source-arn': source})
            self.new(f'{name} may be called only by {verb} {path}')

    def bucket_policy(self):
        aws = self.aws
        self.section('Who may read the storage')
        b = {'bucket': self.bucket_name}
        have = None if self.bucket_new else aws.read_or_none('s3api', 'get-bucket-policy', b, 'NoSuchBucketPolicy')
        if have:
            if self.dist_arn != NEW and self.dist_arn not in have.get('Policy', ''):
                raise stale(f'the read rules on {self.bucket_name}', 'name another cache')
            self.have('read rules')
            return
        aws.write('s3api', 'put-public-access-block', self.bucket_name, dict(b, **{
            'public-access-block-configuration': {
                'BlockPublicAcls': True, 'IgnorePublicAcls': True,
                'BlockPublicPolicy': False, 'RestrictPublicBuckets': False}}))
        arn = f'arn:aws:s3:::{self.bucket_name}'
        policy = {'Version': '2012-10-17', 'Statement': [
            {'Sid': 'PublicReadData', 'Effect': 'Allow', 'Principal': '*', 'Action': 's3:GetObject',
             'Resource': f'{arn}/data/*'},
            {'Sid': 'PublicReadMaps', 'Effect': 'Allow', 'Principal': '*', 'Action': 's3:GetObject',
             'Resource': f'{arn}/maps/*'},
            {'Sid': 'AllowCloudFrontReadAdmin', 'Effect': 'Allow',
             'Principal': {'Service': 'cloudfront.amazonaws.com'}, 'Action': 's3:GetObject',
             'Resource': f'{arn}/admin/*', 'Condition': {'StringEquals': {'AWS:SourceArn': self.dist_arn}}},
        ]}
        aws.write('s3api', 'put-bucket-policy', self.bucket_name, dict(b, policy=json.dumps(policy)))
        self.new('read rules: data/ and maps/ for anyone, admin/ for the copy\'s cache only')

    def summary(self):
        out = self.out
        out('')
        if not self.made:
            out('Nothing to create: the practice copy is already complete.')
        elif self.aws.dry:
            out(f'Practice mode: {self.made} things would be created. Nothing was changed.')
        else:
            out(f'Done: {self.made} things created.')
            out('The new cache takes 5 to 15 minutes before its address answers.')
        out('')
        out('Settings for the server (lambda/shared/environment.mjs, the sandbox entry):')
        out(f'  bucket: {self.bucket_name}')
        out(f'  distributionId: {self.dist_id}')
        out(f'  userPoolId: {self.pool_id}')
        out('')
        out(f'Settings for the staff app (admin/environment.js, a new entry for {self.dist_domain}):')
        out(f'  apiEndpoint: {self.api_url}')
        out(f'  publicUrl: {self.public_url}')
        out(f'  userPoolId: {self.pool_id}')
        out(f'  clientId: {self.client_id}')
        out(f'  hostedUiDomain: {self.hosted_ui}')
        out(f'  redirectUri: {self.redirect}')
        out('')
        out('None of these is a secret. Paste this block to the agent.')


class Remover:
    def __init__(self, aws, ask, out):
        self.aws = aws
        self.ask = ask
        self.out = out
        self.found = 0

    def confirm(self, question):
        self.found += 1
        if self.aws.dry:
            self.out('  would delete: ' + question)
            return False
        return self.ask(f'Delete {question}? [y/N] ').strip().lower() in ('y', 'yes')

    def run(self):
        aws = self.aws
        self.out('Practice mode: nothing will be deleted.' if aws.dry else
                 'Removing the practice copy. You are asked before each piece; anything but "y" keeps it.')
        self.api()
        self.functions()
        self.logs()
        self.role()
        self.logins()
        self.bucket()
        self.cache()
        if not self.found:
            self.out('Nothing of the practice copy was found.')

    def api(self):
        aws = self.aws
        for a in aws.read_all('apigateway', 'get-rest-apis', {'limit': 500}, 'items', 'position', 'position'):
            if a['name'] == API_NAME:
                aws.ours.add(a['id'])
                if self.confirm(f'the server address {API_NAME} ({a["id"]})'):
                    aws.write('apigateway', 'delete-rest-api', a['id'], {'rest-api-id': a['id']})
                    self.out(f'  deleted {API_NAME}')

    def functions(self):
        aws = self.aws
        names = [PREFIX + n for n in FUNCTIONS
                 if aws.read_or_none('lambda', 'get-function', {'function-name': PREFIX + n},
                                     'ResourceNotFoundException')]
        if names and self.confirm(f'these {len(names)} server functions ({PREFIX}...)'):
            for n in names:
                aws.write('lambda', 'delete-function', n, {'function-name': n})
            self.out(f'  deleted {len(names)} server functions')

    def logs(self):
        aws = self.aws
        groups = [g['logGroupName'] for g in aws.read(
            'logs', 'describe-log-groups', {'log-group-name-prefix': '/aws/lambda/' + PREFIX}).get('logGroups', [])]
        groups = [g for g in groups if g[len('/aws/lambda/'):].startswith(PREFIX)]
        if groups and self.confirm(f'these {len(groups)} log groups (/aws/lambda/{PREFIX}...)'):
            for g in groups:
                aws.write('logs', 'delete-log-group', g, {'log-group-name': g})
            self.out(f'  deleted {len(groups)} log groups')

    def role(self):
        aws = self.aws
        r = {'role-name': ROLE_NAME}
        if not aws.read_or_none('iam', 'get-role', r, 'NoSuchEntity'):
            return
        if not self.confirm(f'the permission role {ROLE_NAME}'):
            return
        for p in aws.read('iam', 'list-attached-role-policies', r).get('AttachedPolicies', []):
            aws.write('iam', 'detach-role-policy', ROLE_NAME, dict(r, **{'policy-arn': p['PolicyArn']}))
        for name in aws.read('iam', 'list-role-policies', r).get('PolicyNames', []):
            aws.write('iam', 'delete-role-policy', ROLE_NAME, dict(r, **{'policy-name': name}))
        aws.write('iam', 'delete-role', ROLE_NAME, r)
        self.out(f'  deleted {ROLE_NAME}')

    def logins(self):
        aws = self.aws
        for pool in aws.read_all('cognito-idp', 'list-user-pools', {'max-results': 60}, 'UserPools',
                                 'next-token', 'NextToken'):
            if pool['Name'] != POOL_NAME:
                continue
            pid = pool['Id']
            aws.ours.add(pid)
            if not self.confirm(f'the login pool {POOL_NAME} ({pid}), with its sign-in page and all its test accounts'):
                continue
            p = {'user-pool-id': pid}
            domain = aws.read('cognito-idp', 'describe-user-pool', p)['UserPool'].get('Domain')
            if domain:
                aws.ours.add(domain)
                aws.write('cognito-idp', 'delete-user-pool-domain', domain, dict(p, domain=domain))
            aws.write('cognito-idp', 'delete-user-pool', pid, p)
            self.out(f'  deleted {POOL_NAME}')

    def bucket(self):
        aws = self.aws
        for b in aws.read('s3api', 'list-buckets').get('Buckets', []):
            name = b['Name']
            if not name.startswith(BUCKET_PREFIX):
                continue
            if not self.confirm(f'the storage bucket {name} and every file in it'):
                continue
            aws.write('s3', 'rm', name, {'_pos': [f's3://{name}'], 'recursive': True, 'only-show-errors': True})
            aws.write('s3api', 'delete-bucket', name, {'bucket': name})
            self.out(f'  deleted {name}')

    def cache(self):
        aws = self.aws
        dists = aws.read('cloudfront', 'list-distributions').get('DistributionList', {}).get('Items', []) or []
        mine = [d for d in dists if d.get('Comment') == DIST_COMMENT]
        for d in mine:
            did = d['Id']
            aws.ours.add(did)
            cur = aws.read('cloudfront', 'get-distribution', {'id': did})
            enabled = cur['Distribution']['DistributionConfig']['Enabled']
            status = cur['Distribution']['Status']
            if enabled:
                if self.confirm(f'the cache {DIST_COMMENT} ({d["DomainName"]}): first it is switched off'):
                    got = aws.read('cloudfront', 'get-distribution-config', {'id': did})
                    cfg = dict(got['DistributionConfig'], Enabled=False)
                    aws.write('cloudfront', 'update-distribution', did,
                              {'id': did, 'if-match': got['ETag'], 'distribution-config': cfg})
                    self.out('  switched off. Amazon needs about 15 minutes; run this again then to delete it.')
            elif status != 'Deployed':
                self.found += 1
                self.out(f'  the cache {DIST_COMMENT} is still switching off; run this again in a few minutes.')
            elif self.confirm(f'the cache {DIST_COMMENT} ({d["DomainName"]})'):
                aws.write('cloudfront', 'delete-distribution', did, {'id': did, 'if-match': cur['ETag']})
                self.out(f'  deleted {DIST_COMMENT}')
                mine = [m for m in mine if m['Id'] != did]
        if mine:
            return  # the access setting stays until its cache is gone
        oacs = aws.read('cloudfront', 'list-origin-access-controls').get(
            'OriginAccessControlList', {}).get('Items', []) or []
        for o in oacs:
            if o['Name'] != OAC_NAME:
                continue
            aws.ours.add(o['Id'])
            if self.confirm(f'the cache access setting {OAC_NAME}'):
                etag = aws.read('cloudfront', 'get-origin-access-control', {'id': o['Id']})['ETag']
                aws.write('cloudfront', 'delete-origin-access-control', o['Id'], {'id': o['Id'], 'if-match': etag})
                self.out(f'  deleted {OAC_NAME}')


def main(argv, runner=run_aws, ask=input, out=print, sleep=time.sleep, new_suffix=lambda: secrets.token_hex(3)):
    parser = argparse.ArgumentParser(prog='sandbox_aws.py', description='Build or remove the Primo Maps practice copy.')
    sub = parser.add_subparsers(dest='cmd', required=True)
    b = sub.add_parser('build', help='create what is missing of the practice copy')
    b.add_argument('--dry-run', action='store_true', help='only print what would be created')
    b.add_argument('--admin-email', help='make one admin test account for this email')
    b.add_argument('--resend-invite', action='store_true',
                   help='email the admin test account a new temporary password, if it has not signed in yet')
    r = sub.add_parser('remove', help='delete the practice copy, asking before each piece')
    r.add_argument('--dry-run', action='store_true', help='only print what would be deleted')
    args = parser.parse_args(argv)

    raw_out = out

    def out(line=''):
        raw_out(hide_account(line))

    aws = Aws(runner, dry=args.dry_run, out=out)
    try:
        if args.cmd == 'build':
            Builder(aws, out, sleep, new_suffix, args.admin_email, args.resend_invite).run()
        else:
            Remover(aws, ask, out).run()
    except SafetyError as e:
        out(f'Stopped for safety, nothing more was sent: {e}')
        return 2
    except StopError as e:
        out(f'Stopped: {e}')
        return 1
    except AwsError as e:
        out(f'Stopped: {e}')
        if re.search(r'ExpiredToken|InvalidClientTokenId|UnrecognizedClient|SSO|token', str(e)):
            out('Your Amazon sign-in may have expired: run "aws sso login" and try again.')
        out('Running the script again continues from where it stopped.')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
