"""A pretend Amazon for the sandbox build/remove tests (issue 294).

It stands in for the `aws` command: the script under test hands it the exact
command line it would run, and it answers the way the real command does
(JSON on success; "An error occurred (Code) ..." and a non-zero exit on a
failure). It keeps just enough state to answer the commands the script uses.
A command it does not know fails the test loudly (AttributeError).
"""
import json
import re

MUTATING = re.compile(r'^(create|put|add|delete|update|attach|detach|admin-create|rm)')

LIVE = {
    'bucket': 'tau-cenlib-primo-assets-hagay-3602',
    'distribution': 'E5SR0E5GM5GSB',
    'api': 'tt3xt4tr09',
    'pool': 'us-east-1_g9q5cPhVg',
    'role': 'primo-maps-lambda-role',
}


class Err(Exception):
    def __init__(self, code, msg='pretend'):
        super().__init__(code)
        self.code = code
        self.msg = msg


def parse(args):
    out, pos, i = {}, [], 0
    while i < len(args):
        a = args[i]
        if a.startswith('--'):
            key = a[2:]
            if i + 1 < len(args) and not args[i + 1].startswith('--'):
                out[key] = args[i + 1]
                i += 2
            else:
                out[key] = True
                i += 1
        else:
            pos.append(a)
            i += 1
    if pos:
        out['_pos'] = pos
    return out


def j(v):
    return json.loads(v) if isinstance(v, str) and v[:1] in '{[' else v


class FakeAws:
    def __init__(self, with_live=False):
        self.calls = []
        self.acct = '111122223333'
        self.n = 0
        self.buckets = {}
        self.oacs = {}
        self.dists = {}
        self.pools = {}
        self.roles = {}
        self.logs = {}
        self.functions = {}
        self.apis = {}
        self.page_size = 0          # >0: list-user-pools / get-rest-apis answer in pages
        self.refuse_runtimes = set()  # runtimes create-function refuses
        self.refs = set()           # cache CallerReferences ever used
        self.fail_ops = {}          # op -> (code, message): that command fails
        self.taken_domains = set()  # sign-in page names someone else holds
        self.user_status = {}
        self.resent = []
        if with_live:
            self._add_live()

    # ---- plumbing -------------------------------------------------------
    def nid(self, prefix):
        self.n += 1
        return f'{prefix}{self.n:04d}'

    def __call__(self, argv):
        assert argv[0] == 'aws', argv
        svc, op = argv[1], argv[2]
        params = parse(argv[3:])
        assert params.get('region') == 'us-east-1', argv
        self.calls.append((svc, op, params))
        if op in self.fail_ops:
            code, msg = self.fail_ops[op]
            return 254, '', f'\nAn error occurred ({code}) when calling the {op} operation: {msg}\n'
        handler = getattr(self, f'{svc}_{op}'.replace('-', '_'))
        try:
            res = handler(params)
        except Err as e:
            return 254, '', f'\nAn error occurred ({e.code}) when calling the {op} operation: {e.msg}\n'
        return 0, ('' if res is None else json.dumps(res)), ''

    def writes(self):
        return [c for c in self.calls if MUTATING.match(c[1])]

    def _add_live(self):
        self.buckets[LIVE['bucket']] = {'policy': '{}', 'lifecycle': {}, 'pab': {}, 'objects': 9}
        self.dists[LIVE['distribution']] = self._dist(LIVE['distribution'], 'Used for Primo NDE maps addon')
        self.pools[LIVE['pool']] = {'name': 'primo-maps-users', 'domain': 'primo-maps-auth',
                                   'clients': {'c1': {'ClientName': 'primo-maps-spa-client'}}, 'users': {}}
        self.roles[LIVE['role']] = {'policies': {'cognito-admin-policy': '{}'}}
        self.apis[LIVE['api']] = {'name': 'PrimoMapsAdmin', 'resources': {'r0': {'path': '/', 'methods': {}}},
                                  'responses': {}, 'stages': {'prod'}}
        for fn in ('getCsv', 'putCsv'):
            self.functions['primo-maps-' + fn] = {'config': {}, 'policy': {}}
            self.logs['/aws/lambda/primo-maps-' + fn] = None

    # ---- sts ------------------------------------------------------------
    def sts_get_caller_identity(self, p):
        return {'Account': self.acct}

    # ---- s3 -------------------------------------------------------------
    def _bucket(self, p):
        b = self.buckets.get(p['bucket'])
        if b is None:
            raise Err('NoSuchBucket')
        return b

    def s3api_list_buckets(self, p):
        return {'Buckets': [{'Name': n} for n in self.buckets]}

    def s3api_create_bucket(self, p):
        if p['bucket'] in self.buckets:
            raise Err('BucketAlreadyOwnedByYou')
        self.buckets[p['bucket']] = {'policy': None, 'lifecycle': None, 'pab': None, 'objects': 0}
        return {'Location': '/' + p['bucket']}

    def s3api_get_bucket_policy(self, p):
        b = self._bucket(p)
        if b['policy'] is None:
            raise Err('NoSuchBucketPolicy')
        return {'Policy': b['policy']}

    def s3api_put_bucket_policy(self, p):
        b = self._bucket(p)
        assert b['pab'] is not None, 'public access block must be relaxed first'
        b['policy'] = p['policy']

    def s3api_put_public_access_block(self, p):
        self._bucket(p)['pab'] = j(p['public-access-block-configuration'])

    def s3api_get_bucket_lifecycle_configuration(self, p):
        b = self._bucket(p)
        if b['lifecycle'] is None:
            raise Err('NoSuchLifecycleConfiguration')
        return b['lifecycle']

    def s3api_put_bucket_lifecycle_configuration(self, p):
        self._bucket(p)['lifecycle'] = j(p['lifecycle-configuration'])

    def s3api_delete_bucket(self, p):
        b = self._bucket(p)
        if b['objects']:
            raise Err('BucketNotEmpty')
        del self.buckets[p['bucket']]

    def s3_rm(self, p):
        name = p['_pos'][0][len('s3://'):]
        assert p.get('recursive') is True
        self.buckets[name]['objects'] = 0

    # ---- cloudfront -----------------------------------------------------
    def _dist(self, did, comment, config=None):
        return {'Id': did, 'ARN': f'arn:aws:cloudfront::{self.acct}:distribution/{did}',
                'DomainName': did.lower() + '.cloudfront.net', 'Comment': comment,
                'Enabled': True, 'Status': 'Deployed', 'config': config or {'Comment': comment, 'Enabled': True}}

    def cloudfront_list_origin_access_controls(self, p):
        return {'OriginAccessControlList': {'Items': [{'Id': k, 'Name': v} for k, v in self.oacs.items()]}}

    def cloudfront_create_origin_access_control(self, p):
        cfg = j(p['origin-access-control-config'])
        oid = self.nid('EOAC')
        self.oacs[oid] = cfg['Name']
        return {'OriginAccessControl': {'Id': oid, 'OriginAccessControlConfig': cfg}}

    def cloudfront_get_origin_access_control(self, p):
        if p['id'] not in self.oacs:
            raise Err('NoSuchOriginAccessControl')
        return {'ETag': 'etag-oac', 'OriginAccessControl': {'Id': p['id']}}

    def cloudfront_delete_origin_access_control(self, p):
        assert p['if-match'] == 'etag-oac'
        assert not self.dists or all(d['config'].get('Origins') is None for d in self.dists.values()), 'OAC in use'
        del self.oacs[p['id']]

    def cloudfront_list_distributions(self, p):
        items = [dict({k: d[k] for k in ('Id', 'ARN', 'DomainName', 'Comment', 'Enabled', 'Status')},
                      Origins=d['config'].get('Origins', {'Quantity': 0})) for d in self.dists.values()]
        return {'DistributionList': {'Items': items} if items else {'Quantity': 0}}

    def cloudfront_create_distribution(self, p):
        cfg = j(p['distribution-config'])
        if cfg['CallerReference'] in self.refs:
            raise Err('DistributionAlreadyExists')
        self.refs.add(cfg['CallerReference'])
        for o in cfg['Origins']['Items']:
            if o['DomainName'].split('.s3.')[0] not in self.buckets:
                raise Err('InvalidArgument', 'The parameter Origin DomainName does not refer to a valid S3 bucket.')
        did = self.nid('ESB')
        self.dists[did] = self._dist(did, cfg['Comment'], cfg)
        d = self.dists[did]
        return {'Distribution': {'Id': did, 'ARN': d['ARN'], 'DomainName': d['DomainName']}}

    def cloudfront_get_distribution(self, p):
        d = self.dists.get(p['id'])
        if d is None:
            raise Err('NoSuchDistribution')
        return {'ETag': 'etag-' + d['Status'], 'Distribution': {'Id': d['Id'], 'Status': d['Status'],
                'DistributionConfig': {'Enabled': d['Enabled']}}}

    def cloudfront_get_distribution_config(self, p):
        d = self.dists[p['id']]
        return {'ETag': 'etag-cfg', 'DistributionConfig': dict(d['config'], Enabled=d['Enabled'])}

    def cloudfront_update_distribution(self, p):
        assert p['if-match'] == 'etag-cfg'
        d = self.dists[p['id']]
        cfg = j(p['distribution-config'])
        d['Enabled'] = cfg['Enabled']
        d['Status'] = 'InProgress'

    def cloudfront_delete_distribution(self, p):
        d = self.dists[p['id']]
        assert not d['Enabled'] and d['Status'] == 'Deployed', 'must be switched off and settled'
        assert p['if-match'] == 'etag-Deployed'
        del self.dists[p['id']]

    # ---- cognito --------------------------------------------------------
    def _pool(self, p):
        pool = self.pools.get(p['user-pool-id'])
        if pool is None:
            raise Err('ResourceNotFoundException')
        return pool

    def _page(self, items, token, key, tkey):
        start = int(token or 0)
        size = self.page_size or len(items) or 1
        out = {key: items[start:start + size]}
        if start + size < len(items):
            out[tkey] = str(start + size)
        return out

    def cognito_idp_list_user_pools(self, p):
        assert p['max-results']
        items = [{'Id': k, 'Name': v['name']} for k, v in self.pools.items()]
        return self._page(items, p.get('next-token'), 'UserPools', 'NextToken')

    def cognito_idp_create_user_pool(self, p):
        pid = 'us-east-1_' + self.nid('SB')
        self.pools[pid] = {'name': p['pool-name'], 'domain': None, 'clients': {}, 'users': {}, 'create': p}
        return {'UserPool': {'Id': pid, 'Arn': f'arn:aws:cognito-idp:us-east-1:{self.acct}:userpool/{pid}'}}

    def cognito_idp_describe_user_pool(self, p):
        pool = self._pool(p)
        out = {'Id': p['user-pool-id'], 'Name': pool['name']}
        if pool['domain']:
            out['Domain'] = pool['domain']
        return {'UserPool': out}

    def cognito_idp_create_user_pool_domain(self, p):
        pool = self._pool(p)
        assert pool['domain'] is None
        if p['domain'] in self.taken_domains:
            raise Err('InvalidParameterException', 'Domain already associated with another user pool.')
        pool['domain'] = p['domain']

    def cognito_idp_delete_user_pool_domain(self, p):
        pool = self._pool(p)
        assert pool['domain'] == p['domain']
        pool['domain'] = None

    def cognito_idp_list_user_pool_clients(self, p):
        pool = self._pool(p)
        items = [{'ClientId': k, 'ClientName': v['ClientName']} for k, v in pool['clients'].items()]
        return self._page(items, p.get('next-token'), 'UserPoolClients', 'NextToken')

    def cognito_idp_describe_user_pool_client(self, p):
        c = self._pool(p)['clients'][p['client-id']]
        cr = c.get('create', {})
        return {'UserPoolClient': {'ClientId': p['client-id'], 'ClientName': c['ClientName'],
                                   'CallbackURLs': j(cr.get('callback-urls', '[]'))}}

    def cognito_idp_create_user_pool_client(self, p):
        pool = self._pool(p)
        cid = self.nid('client')
        pool['clients'][cid] = {'ClientName': p['client-name'], 'create': p}
        return {'UserPoolClient': {'ClientId': cid, 'ClientName': p['client-name']}}

    def cognito_idp_admin_get_user(self, p):
        if p['username'] not in self._pool(p)['users']:
            raise Err('UserNotFoundException')
        return {'Username': p['username'], 'UserStatus': self.user_status.get(p['username'], 'CONFIRMED')}

    def cognito_idp_admin_create_user(self, p):
        users = self._pool(p)['users']
        if p.get('message-action') == 'RESEND':
            assert p['username'] in users
            self.resent.append(p['username'])
            return {'User': {'Username': p['username']}}
        assert p['username'] not in users
        users[p['username']] = j(p['user-attributes'])
        self.user_status[p['username']] = 'FORCE_CHANGE_PASSWORD'
        return {'User': {'Username': p['username']}}

    def cognito_idp_delete_user_pool(self, p):
        pool = self._pool(p)
        assert pool['domain'] is None, 'domain first'
        del self.pools[p['user-pool-id']]

    # ---- iam ------------------------------------------------------------
    def iam_get_role(self, p):
        if p['role-name'] not in self.roles:
            raise Err('NoSuchEntity')
        return {'Role': {'RoleName': p['role-name'], 'Arn': f'arn:aws:iam::{self.acct}:role/{p["role-name"]}'}}

    def iam_create_role(self, p):
        self.roles[p['role-name']] = {'policies': {}, 'trust': j(p['assume-role-policy-document'])}
        return {'Role': {'RoleName': p['role-name'], 'Arn': f'arn:aws:iam::{self.acct}:role/{p["role-name"]}'}}

    def iam_get_role_policy(self, p):
        pol = self.roles[p['role-name']]['policies'].get(p['policy-name'])
        if pol is None:
            raise Err('NoSuchEntity')
        return {'PolicyDocument': pol}

    def iam_put_role_policy(self, p):
        self.roles[p['role-name']]['policies'][p['policy-name']] = j(p['policy-document'])

    def iam_list_role_policies(self, p):
        return {'PolicyNames': list(self.roles[p['role-name']]['policies'])}

    def iam_list_attached_role_policies(self, p):
        return {'AttachedPolicies': []}

    def iam_delete_role_policy(self, p):
        del self.roles[p['role-name']]['policies'][p['policy-name']]

    def iam_delete_role(self, p):
        assert not self.roles[p['role-name']]['policies'], 'policies first'
        del self.roles[p['role-name']]

    # ---- logs -----------------------------------------------------------
    def logs_describe_log_groups(self, p):
        pre = p['log-group-name-prefix']
        groups = []
        for name, days in self.logs.items():
            if name.startswith(pre):
                g = {'logGroupName': name}
                if days:
                    g['retentionInDays'] = days
                groups.append(g)
        return {'logGroups': groups}

    def logs_create_log_group(self, p):
        assert p['log-group-name'] not in self.logs
        self.logs[p['log-group-name']] = None

    def logs_put_retention_policy(self, p):
        assert p['log-group-name'] in self.logs
        self.logs[p['log-group-name']] = int(p['retention-in-days'])

    def logs_delete_log_group(self, p):
        del self.logs[p['log-group-name']]

    # ---- lambda ---------------------------------------------------------
    def lambda_get_function(self, p):
        f = self.functions.get(p['function-name'])
        if f is None:
            raise Err('ResourceNotFoundException')
        cfg = f['config']
        env = j(cfg.get('environment', '{}')) or {}
        return {'Configuration': {'FunctionName': p['function-name'], 'Environment': env}}

    def lambda_create_function(self, p):
        name = p['function-name']
        assert name not in self.functions
        assert p['zip-file'].startswith('fileb://')
        if p['runtime'] in self.refuse_runtimes:
            raise Err('InvalidParameterValueException', f'The runtime parameter of {p["runtime"]} is no longer '
                      'supported for creating or updating AWS Lambda functions.')
        role = p['role'].rsplit('/', 1)[-1]
        assert role in self.roles, 'role must exist'
        self.functions[name] = {'config': p, 'policy': {}}
        return {'FunctionName': name,
                'FunctionArn': f'arn:aws:lambda:us-east-1:{self.acct}:function:{name}'}

    def lambda_get_policy(self, p):
        f = self.functions.get(p['function-name'])
        if f is None or not f['policy']:
            raise Err('ResourceNotFoundException')
        stmts = [dict(Sid=k, **v) for k, v in f['policy'].items()]
        return {'Policy': json.dumps({'Statement': stmts})}

    def lambda_add_permission(self, p):
        f = self.functions[p['function-name']]
        assert p['statement-id'] not in f['policy']
        f['policy'][p['statement-id']] = {'SourceArn': p['source-arn'], 'Principal': p['principal']}

    def lambda_delete_function(self, p):
        del self.functions[p['function-name']]

    # ---- api gateway ----------------------------------------------------
    def _api(self, p):
        a = self.apis.get(p['rest-api-id'])
        if a is None:
            raise Err('NotFoundException')
        return a

    def apigateway_get_rest_apis(self, p):
        items = [{'id': k, 'name': v['name']} for k, v in self.apis.items()]
        return self._page(items, p.get('position'), 'items', 'position')

    def apigateway_create_rest_api(self, p):
        aid = self.nid('sbapi')
        root = self.nid('root')
        self.apis[aid] = {'name': p['name'], 'resources': {root: {'path': '/', 'methods': {}}},
                          'responses': {}, 'stages': set(), 'deployments': 0,
                          'endpoint': j(p['endpoint-configuration'])}
        return {'id': aid, 'name': p['name'], 'rootResourceId': root}

    def apigateway_get_resources(self, p):
        a = self._api(p)
        items = []
        for rid, r in a['resources'].items():
            it = {'id': rid, 'path': r['path']}
            if r['methods']:
                it['resourceMethods'] = r['methods']
            items.append(it)
        return {'items': items}

    def apigateway_create_resource(self, p):
        a = self._api(p)
        parent = a['resources'][p['parent-id']]
        path = (parent['path'].rstrip('/') + '/' + p['path-part'])
        assert all(r['path'] != path for r in a['resources'].values())
        rid = self.nid('res')
        a['resources'][rid] = {'path': path, 'methods': {}}
        return {'id': rid, 'path': path}

    def _method(self, p):
        return self._api(p)['resources'][p['resource-id']]['methods']

    def apigateway_put_method(self, p):
        ms = self._method(p)
        assert p['http-method'] not in ms
        ms[p['http-method']] = {'httpMethod': p['http-method'], 'authorizationType': p['authorization-type']}

    def apigateway_put_integration(self, p):
        m = self._method(p)[p['http-method']]
        assert 'methodIntegration' not in m
        m['methodIntegration'] = {'type': p['type'], 'uri': p.get('uri'),
                                  'httpMethod': p.get('integration-http-method'),
                                  'requestTemplates': j(p.get('request-templates'))}

    def apigateway_put_method_response(self, p):
        m = self._method(p)[p['http-method']]
        m.setdefault('methodResponses', {})[p['status-code']] = {'responseParameters': j(p['response-parameters'])}

    def apigateway_put_integration_response(self, p):
        m = self._method(p)[p['http-method']]
        m['methodIntegration'].setdefault('integrationResponses', {})[p['status-code']] = {
            'responseParameters': j(p['response-parameters'])}

    def apigateway_get_gateway_response(self, p):
        a = self._api(p)
        r = a['responses'].get(p['response-type'])
        if r is None:
            return {'responseType': p['response-type'], 'responseParameters': {}, 'defaultResponse': True}
        return {'responseType': p['response-type'], 'responseParameters': r, 'defaultResponse': False}

    def apigateway_put_gateway_response(self, p):
        self._api(p)['responses'][p['response-type']] = j(p['response-parameters'])

    def apigateway_get_stages(self, p):
        a = self._api(p)
        return {'item': [{'stageName': s, 'description': a.get('stage_desc', {}).get(s, '')} for s in a['stages']]}

    def apigateway_update_stage(self, p):
        a = self._api(p)
        assert p['stage-name'] in a['stages']
        for op in j(p['patch-operations']):
            assert op['op'] == 'replace' and op['path'] == '/description'
            a.setdefault('stage_desc', {})[p['stage-name']] = op['value']

    def apigateway_create_deployment(self, p):
        a = self._api(p)
        a['stages'].add(p['stage-name'])
        a['deployments'] = a.get('deployments', 0) + 1
        return {'id': self.nid('dep')}

    def apigateway_delete_rest_api(self, p):
        self._api(p)
        del self.apis[p['rest-api-id']]
