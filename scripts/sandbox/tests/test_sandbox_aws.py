"""Tests for the practice-copy build and removal scripts (issue 294).

Run from the repo root:  python3 -m unittest discover -s scripts/sandbox/tests

Each test runs the real script logic against a pretend Amazon (fake_aws.py)
that records every command, so the checks are on what the script would ask
Amazon to do: what it creates, what it never touches, and what it prints.
"""
import json
import os
import re
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

import sandbox_aws  # noqa: E402
from fake_aws import FakeAws, LIVE  # noqa: E402

REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
EMAIL = 'owner@example.org'


def run(fake, *argv, answers=None):
    lines = []
    asked = []
    answers = list(answers or [])

    def ask(q):
        asked.append(q)
        return answers.pop(0) if answers else 'n'

    code = sandbox_aws.main(list(argv), runner=fake, ask=ask, out=lines.append,
                            sleep=lambda s: None, new_suffix=lambda: 'a1b2c3')
    return code, '\n'.join(lines), asked


def built():
    fake = FakeAws(with_live=True)
    code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
    assert code == 0, out
    return fake, out


def live_values():
    return [LIVE['bucket'], LIVE['distribution'], LIVE['api'], LIVE['pool'], LIVE['role'],
            'primo-maps-users', 'primo-maps-auth', 'PrimoMapsAdmin', 'd3h8i7y9p8lyw7']


class BuildCreatesTheCopy(unittest.TestCase):
    def test_builds_every_piece_named_for_the_copy(self):
        fake, out = built()
        self.assertEqual([b for b in fake.buckets if b.startswith('primo-maps-sb-')], ['primo-maps-sb-assets-a1b2c3'])
        self.assertEqual([d['Comment'] for d in fake.dists.values() if d['Comment'].startswith('primo-maps-sb')],
                         ['primo-maps-sb-cache'])
        self.assertIn('primo-maps-sb-oac', fake.oacs.values())
        sb_pools = [p for p in fake.pools.values() if p['name'] == 'primo-maps-sb-users']
        self.assertEqual(len(sb_pools), 1)
        self.assertEqual(sb_pools[0]['domain'], 'primo-maps-sb-auth-a1b2c3')
        self.assertEqual([c['ClientName'] for c in sb_pools[0]['clients'].values()], ['primo-maps-sb-spa-client'])
        self.assertIn('primo-maps-sb-lambda-role', fake.roles)
        sb_fns = sorted(f for f in fake.functions if f.startswith('primo-maps-sb-'))
        self.assertEqual(sb_fns, sorted('primo-maps-sb-' + n for n in sandbox_aws.FUNCTIONS))
        self.assertEqual(len(sb_fns), 20)
        sb_api = [a for a in fake.apis.values() if a['name'] == 'primo-maps-sb-api']
        self.assertEqual(len(sb_api), 1)
        self.assertEqual(sb_api[0]['endpoint'], {'types': ['REGIONAL']})
        self.assertEqual(sb_api[0]['stages'], {'prod'})

    def test_every_write_names_only_the_copy_and_never_a_live_piece(self):
        fake, _ = built()
        self.assertTrue(fake.writes())
        for svc, op, params in fake.writes():
            text = json.dumps(params)
            for live in live_values():
                self.assertNotIn(live, text, f'{svc} {op} mentions live {live}')
            self.assertRegex(text, r'primo-maps-sb-|ESB\d|sbapi\d|us-east-1_SB\d|res\d|root\d',
                             f'{svc} {op} names nothing of the copy')

    def test_live_pieces_are_left_exactly_as_they_were(self):
        fake = FakeAws(with_live=True)
        before = json.dumps([fake.buckets[LIVE['bucket']], fake.pools[LIVE['pool']], fake.roles[LIVE['role']],
                             fake.dists[LIVE['distribution']]], sort_keys=True, default=list)
        run(fake, 'build', '--admin-email', EMAIL)
        after = json.dumps([fake.buckets[LIVE['bucket']], fake.pools[LIVE['pool']], fake.roles[LIVE['role']],
                            fake.dists[LIVE['distribution']]], sort_keys=True, default=list)
        self.assertEqual(before, after)

    def test_routes_match_the_live_server_address(self):
        fake, _ = built()
        api = next(a for a in fake.apis.values() if a['name'] == 'primo-maps-sb-api')
        got = set()
        for r in api['resources'].values():
            for m, body in r['methods'].items():
                if m == 'OPTIONS':
                    self.assertEqual(body['methodIntegration']['type'], 'MOCK')
                    hdrs = body['methodIntegration']['integrationResponses']['200']['responseParameters']
                    self.assertEqual(hdrs['method.response.header.Access-Control-Allow-Origin'], "'*'")
                    continue
                integ = body['methodIntegration']
                self.assertEqual(body['authorizationType'], 'NONE')
                self.assertEqual((integ['type'], integ['httpMethod']), ('AWS_PROXY', 'POST'))
                fn = re.search(r'function:(primo-maps-sb-\w+)/invocations', integ['uri']).group(1)
                got.add((r['path'], m, fn[len('primo-maps-sb-'):]))
        want = {(p, m, f) for p, m, f in sandbox_aws.ROUTES}
        self.assertEqual(got, want)
        self.assertEqual(len(want), 20)
        self.assertIn(('/api/csv', 'PUT', 'putCsv'), want)
        self.assertIn(('/api/users/{username}/reset-password', 'POST', 'resetUserPassword'), want)

    def test_each_function_may_be_called_only_by_its_own_route(self):
        fake, _ = built()
        api_id = next(k for k, a in fake.apis.items() if a['name'] == 'primo-maps-sb-api')
        for path, method, fn in sandbox_aws.ROUTES:
            policy = fake.functions['primo-maps-sb-' + fn]['policy']
            self.assertEqual(len(policy), 1, fn)
            stmt = next(iter(policy.values()))
            self.assertEqual(stmt['Principal'], 'apigateway.amazonaws.com')
            want = f'arn:aws:execute-api:us-east-1:{fake.acct}:{api_id}/*/{method}' + re.sub(r'\{\w+\}', '*', path)
            self.assertEqual(stmt['SourceArn'], want)

    def test_error_replies_carry_the_cors_header_from_the_start(self):
        fake, _ = built()
        api = next(a for a in fake.apis.values() if a['name'] == 'primo-maps-sb-api')
        for kind in ('DEFAULT_4XX', 'DEFAULT_5XX', 'INTEGRATION_TIMEOUT'):
            self.assertEqual(api['responses'][kind]['gatewayresponse.header.Access-Control-Allow-Origin'], "'*'", kind)

    def test_function_settings_copy_the_blueprint(self):
        fake, _ = built()
        pool = next(p for p in fake.pools.values() if p['name'] == 'primo-maps-sb-users')
        client_id = next(iter(pool['clients']))
        for name, (memory, timeout) in sandbox_aws.FUNCTIONS.items():
            cfg = fake.functions['primo-maps-sb-' + name]['config']
            self.assertEqual(cfg['runtime'], 'nodejs20.x')
            self.assertEqual(cfg['handler'], f'{name}.handler')
            self.assertEqual(json.loads(cfg['architectures']), ['x86_64'])
            self.assertEqual((int(cfg['memory-size']), int(cfg['timeout'])), (memory, timeout), name)
            self.assertTrue(cfg['role'].endswith(':role/primo-maps-sb-lambda-role'))
            env = json.loads(cfg['environment'])['Variables']
            want = {'COGNITO_CLIENT_ID': client_id}
            if name == 'putCsv':
                want['BUNDLE_INVARIANT_ENABLED'] = 'true'
            self.assertEqual(env, want, name)
        self.assertEqual(sandbox_aws.FUNCTIONS['getCsv'], (128, 10))
        self.assertEqual(sandbox_aws.FUNCTIONS['createUser'], (256, 30))
        self.assertEqual(sandbox_aws.FUNCTIONS['restoreVersion'], (256, 30))

    def test_logs_are_kept_30_days(self):
        fake, _ = built()
        for name in sandbox_aws.FUNCTIONS:
            self.assertEqual(fake.logs['/aws/lambda/primo-maps-sb-' + name], 30)

    def test_the_role_reaches_only_the_copys_pieces(self):
        fake, _ = built()
        doc = fake.roles['primo-maps-sb-lambda-role']['policies']['primo-maps-sb-access']
        self.assertEqual(fake.roles['primo-maps-sb-lambda-role']['trust']['Statement'][0]['Principal'],
                         {'Service': 'lambda.amazonaws.com'})
        dist = next(d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache')
        pool_id = next(k for k, p in fake.pools.items() if p['name'] == 'primo-maps-sb-users')
        resources = []
        for stmt in doc['Statement']:
            res = stmt['Resource'] if isinstance(stmt['Resource'], list) else [stmt['Resource']]
            self.assertNotIn('*', res)
            resources += res
        allowed = [
            'arn:aws:s3:::primo-maps-sb-assets-a1b2c3', 'arn:aws:s3:::primo-maps-sb-assets-a1b2c3/*',
            dist['ARN'], f'arn:aws:cognito-idp:us-east-1:{fake.acct}:userpool/{pool_id}',
            f'arn:aws:logs:us-east-1:{fake.acct}:log-group:/aws/lambda/primo-maps-sb-*',
            f'arn:aws:logs:us-east-1:{fake.acct}:log-group:/aws/lambda/primo-maps-sb-*:*',
        ]
        self.assertEqual(sorted(set(resources)), sorted(allowed))
        actions = {a for s in doc['Statement'] for a in (s['Action'] if isinstance(s['Action'], list) else [s['Action']])}
        self.assertIn('s3:PutObject', actions)
        self.assertIn('cloudfront:CreateInvalidation', actions)
        self.assertIn('cognito-idp:AdminCreateUser', actions)
        self.assertFalse([a for a in actions if a.endswith(':*')])

    def test_login_pool_and_app_copy_the_live_settings_with_copy_return_address(self):
        fake, _ = built()
        pool = next(p for p in fake.pools.values() if p['name'] == 'primo-maps-sb-users')
        c = pool['create']
        self.assertEqual(json.loads(c['username-attributes']), ['email'])
        self.assertEqual(c['mfa-configuration'], 'OFF')
        self.assertEqual(json.loads(c['username-configuration']), {'CaseSensitive': False},
                         'an email signs in whatever its capitals (fixed for good when the pool is made)')
        pw = json.loads(c['policies'])['PasswordPolicy']
        self.assertEqual((pw['MinimumLength'], pw['RequireNumbers'], pw['TemporaryPasswordValidityDays']), (8, True, 7))
        self.assertTrue(json.loads(c['admin-create-user-config'])['AllowAdminCreateUserOnly'])
        names = {a['Name'] for a in json.loads(c['schema'])}
        self.assertEqual(names, {'role', 'allowedRanges'})
        client = next(iter(pool['clients'].values()))['create']
        dist = next(d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache')
        here = f'https://{dist["DomainName"]}/admin/index.html'
        self.assertEqual(json.loads(client['callback-urls']), [here])
        self.assertEqual(json.loads(client['logout-urls']), [here])
        self.assertEqual(json.loads(client['allowed-o-auth-flows']), ['code'])
        self.assertTrue(client.get('no-generate-secret'))
        self.assertNotIn('generate-secret', client)
        self.assertEqual(client['refresh-token-validity'], '30')

    def test_one_admin_test_account_for_the_given_email(self):
        fake, out = built()
        pool = next(p for p in fake.pools.values() if p['name'] == 'primo-maps-sb-users')
        self.assertEqual(list(pool['users']), [EMAIL])
        attrs = {a['Name']: a['Value'] for a in pool['users'][EMAIL]}
        self.assertEqual(attrs, {'email': EMAIL, 'email_verified': 'true', 'custom:role': 'admin'})
        self.assertNotIn(EMAIL, out, 'the email is not echoed, in case the output is pasted somewhere')

    def test_cache_and_bucket_follow_the_blueprint(self):
        fake, _ = built()
        dist = next(d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache')
        cfg = dist['config']
        b = cfg['DefaultCacheBehavior']
        self.assertEqual(b['CachePolicyId'], '658327ea-f89d-4fab-a63d-7e88639e58f6')
        self.assertEqual(b['ResponseHeadersPolicyId'], '5cc3b908-e619-4b99-88e5-2cf7f45965bd')
        self.assertEqual(b['ViewerProtocolPolicy'], 'redirect-to-https')
        self.assertEqual(sorted(b['AllowedMethods']['Items']), ['GET', 'HEAD', 'OPTIONS'])
        origin = cfg['Origins']['Items'][0]
        self.assertEqual(origin['DomainName'], 'primo-maps-sb-assets-a1b2c3.s3.us-east-1.amazonaws.com')
        self.assertIn(origin['OriginAccessControlId'], fake.oacs)
        bucket = fake.buckets['primo-maps-sb-assets-a1b2c3']
        self.assertEqual(bucket['lifecycle']['Rules'][0]['Filter'], {'Prefix': 'staging/'})
        self.assertEqual(bucket['lifecycle']['Rules'][0]['Expiration'], {'Days': 7})
        policy = json.loads(bucket['policy'])
        by_res = {s['Resource']: s for s in policy['Statement']}
        self.assertEqual(sorted(by_res), ['arn:aws:s3:::primo-maps-sb-assets-a1b2c3/admin/*',
                                          'arn:aws:s3:::primo-maps-sb-assets-a1b2c3/data/*',
                                          'arn:aws:s3:::primo-maps-sb-assets-a1b2c3/maps/*'])
        self.assertEqual(by_res['arn:aws:s3:::primo-maps-sb-assets-a1b2c3/data/*']['Principal'], '*')
        admin = by_res['arn:aws:s3:::primo-maps-sb-assets-a1b2c3/admin/*']
        self.assertEqual(admin['Condition']['StringEquals']['AWS:SourceArn'], dist['ARN'])
        self.assertNotIn('CorsConfiguration', json.dumps([c for c in fake.calls]), 'never a CORS rule on the bucket')
        self.assertFalse([c for c in fake.calls if c[1] == 'put-bucket-cors'])

    def test_prints_the_settings_for_both_files_and_no_secret(self):
        fake, out = built()
        dist = next(d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache')
        pool_id = next(k for k, p in fake.pools.items() if p['name'] == 'primo-maps-sb-users')
        api_id = next(k for k, a in fake.apis.items() if a['name'] == 'primo-maps-sb-api')
        client_id = next(iter(fake.pools[pool_id]['clients']))
        for value in ['primo-maps-sb-assets-a1b2c3', dist['Id'], pool_id, client_id, dist['DomainName'],
                      f'https://{api_id}.execute-api.us-east-1.amazonaws.com/prod',
                      'https://primo-maps-sb-auth-a1b2c3.auth.us-east-1.amazoncognito.com',
                      f'https://{dist["DomainName"]}/admin/index.html']:
            self.assertIn(value, out)
        self.assertNotIn(fake.acct, out, 'the account number is not printed')
        self.assertNotRegex(out.lower(), r'secret\s*[:=]')


class BuildIsSafeToRunAgain(unittest.TestCase):
    def test_second_run_creates_nothing(self):
        fake, _ = built()
        fake.calls.clear()
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.writes(), [])
        self.assertIn('Nothing to create', out)

    def test_after_a_stop_halfway_it_adds_only_what_is_missing(self):
        fake, _ = built()
        api = next(a for a in fake.apis.values() if a['name'] == 'primo-maps-sb-api')
        api['responses'].pop('DEFAULT_5XX')
        del fake.functions['primo-maps-sb-getCsv']
        fake.logs['/aws/lambda/primo-maps-sb-putCsv'] = None
        bucket = fake.buckets['primo-maps-sb-assets-a1b2c3']
        bucket['lifecycle'] = None
        fake.calls.clear()
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
        self.assertEqual(code, 0, out)
        ops = sorted((c[1], c[2].get('function-name') or c[2].get('response-type') or c[2].get('log-group-name')
                      or c[2].get('bucket') or c[2].get('stage-name')) for c in fake.writes())
        self.assertEqual(ops, sorted([
            ('put-bucket-lifecycle-configuration', 'primo-maps-sb-assets-a1b2c3'),
            ('create-function', 'primo-maps-sb-getCsv'),
            ('add-permission', 'primo-maps-sb-getCsv'),
            ('put-retention-policy', '/aws/lambda/primo-maps-sb-putCsv'),
            ('put-gateway-response', 'DEFAULT_5XX'),
            ('create-deployment', 'prod'),
            ('update-stage', 'prod'),  # marked "not yet published" before the first change
            ('update-stage', 'prod'),  # and "published" after the deployment
        ]))

    def test_two_copy_buckets_stop_the_build(self):
        fake = FakeAws()
        fake.buckets['primo-maps-sb-assets-aaaaaa'] = {'policy': None, 'lifecycle': None, 'pab': None, 'objects': 0}
        fake.buckets['primo-maps-sb-assets-bbbbbb'] = {'policy': None, 'lifecycle': None, 'pab': None, 'objects': 0}
        code, out, _ = run(fake, 'build')
        self.assertEqual(code, 1)
        self.assertIn('more than one', out)
        self.assertEqual(fake.writes(), [])


class BuildAfterAPartialRemoval(unittest.TestCase):
    """Review of PR 295: a piece that exists but points at old pieces must stop the build, not pass as built."""

    def assert_stops(self, fake, words):
        fake.calls.clear()
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
        self.assertEqual(code, 1, out)
        self.assertIn(words, out)
        self.assertIn('remove', out.lower())
        self.assertEqual(fake.writes(), [], 'stops before changing anything')

    def test_a_switched_off_cache_stops_the_build(self):
        fake, _ = built()
        next(d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache')['Enabled'] = False
        self.assert_stops(fake, 'switched off')

    def test_a_cache_pointing_at_another_bucket_stops_the_build(self):
        fake, _ = built()
        fake.buckets.pop('primo-maps-sb-assets-a1b2c3')
        fake.buckets['primo-maps-sb-assets-ffffff'] = {'policy': None, 'lifecycle': None, 'pab': None, 'objects': 0}
        self.assert_stops(fake, 'primo-maps-sb-cache')

    def test_a_login_app_with_an_old_return_address_stops_the_build(self):
        fake, _ = built()
        pool = next(p for p in fake.pools.values() if p['name'] == 'primo-maps-sb-users')
        next(iter(pool['clients'].values()))['create']['callback-urls'] = '["https://old.cloudfront.net/admin/index.html"]'
        self.assert_stops(fake, 'primo-maps-sb-spa-client')

    def test_a_role_rule_naming_old_pieces_stops_the_build(self):
        fake, _ = built()
        doc = fake.roles['primo-maps-sb-lambda-role']['policies']['primo-maps-sb-access']
        doc['Statement'][1]['Resource'] = 'arn:aws:s3:::primo-maps-sb-assets-000000/*'
        self.assert_stops(fake, 'primo-maps-sb-access')

    def test_a_function_with_an_old_login_app_id_stops_the_build(self):
        fake, _ = built()
        cfg = fake.functions['primo-maps-sb-getCsv']['config']
        cfg['environment'] = json.dumps({'Variables': {'COGNITO_CLIENT_ID': 'old-client'}})
        self.assert_stops(fake, 'primo-maps-sb-getCsv')

    def test_a_function_permission_for_an_old_server_address_stops_the_build(self):
        fake, _ = built()
        pol = fake.functions['primo-maps-sb-putCsv']['policy']
        pol['primo-maps-sb-apigw']['SourceArn'] = 'arn:aws:execute-api:us-east-1:111122223333:oldapi/*/PUT/api/csv'
        self.assert_stops(fake, 'primo-maps-sb-putCsv')

    def test_storage_read_rules_naming_an_old_cache_stop_the_build(self):
        fake, _ = built()
        b = fake.buckets['primo-maps-sb-assets-a1b2c3']
        b['policy'] = b['policy'].replace('distribution/ESB', 'distribution/EOLD')
        self.assert_stops(fake, 'read rules')

    def test_a_rebuilt_cache_gets_a_fresh_reference(self):
        fake, _ = built()
        did = next(k for k, d in fake.dists.items() if d['Comment'] == 'primo-maps-sb-cache')
        oac = next(k for k, v in fake.oacs.items() if v == 'primo-maps-sb-oac')
        del fake.dists[did], fake.oacs[oac]
        fake.buckets['primo-maps-sb-assets-a1b2c3']['policy'] = None
        fake.roles['primo-maps-sb-lambda-role']['policies'].clear()
        pool_id = next(k for k, p in fake.pools.items() if p['name'] == 'primo-maps-sb-users')
        del fake.pools[pool_id]
        for f in [f for f in fake.functions if f.startswith('primo-maps-sb-')]:
            del fake.functions[f]
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
        self.assertEqual(code, 0, out)
        self.assertEqual(len([d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache']), 1)


class AmazonDetails(unittest.TestCase):
    def test_pieces_on_a_later_page_of_results_are_found(self):
        fake, _ = built()
        for i in range(5):
            fake.pools[f'us-east-1_other{i}'] = {'name': f'other-{i}', 'domain': None, 'clients': {}, 'users': {}}
            fake.apis[f'other{i}'] = {'name': f'other-{i}', 'resources': {}, 'responses': {}, 'stages': set()}
        # Put the copy's pool and server address last, then answer two at a time.
        for d in (fake.pools, fake.apis):
            for k in [k for k, v in d.items() if v['name'].startswith('primo-maps-sb-')]:
                d[k] = d.pop(k)
        fake.page_size = 2
        fake.calls.clear()
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.writes(), [])
        code, out, asked = run(fake, 'remove', '--dry-run')
        self.assertIn('primo-maps-sb-users', out)
        self.assertIn('primo-maps-sb-api', out)

    def test_if_amazon_refuses_the_live_node_version_the_next_one_is_used(self):
        fake = FakeAws()
        fake.refuse_runtimes = {'nodejs20.x'}
        code, out, _ = run(fake, 'build')
        self.assertEqual(code, 0, out)
        runtimes = {fake.functions['primo-maps-sb-' + n]['config']['runtime'] for n in sandbox_aws.FUNCTIONS}
        self.assertEqual(runtimes, {'nodejs22.x'})
        self.assertIn('nodejs22.x', out)
        self.assertFalse([c for c in fake.calls if c[1] == 'create-function' and c[2]['runtime'] == 'nodejs20.x'][1:],
                         'after the first refusal it does not keep asking for the old version')

    def test_the_live_node_version_is_used_when_accepted(self):
        fake, _ = built()
        self.assertEqual({fake.functions['primo-maps-sb-' + n]['config']['runtime'] for n in sandbox_aws.FUNCTIONS},
                         {'nodejs20.x'})


class Duplicates(unittest.TestCase):
    """Review round 2 of PR 295: Amazon allows two pools, server addresses or caches with one name."""

    def check(self, add):
        fake, _ = built()
        add(fake)
        fake.calls.clear()
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
        self.assertEqual(code, 1, out)
        self.assertIn('more than one', out)
        self.assertEqual(fake.writes(), [])

    def test_two_copy_login_pools_stop_the_build(self):
        self.check(lambda f: f.pools.__setitem__('us-east-1_dup', {'name': 'primo-maps-sb-users', 'domain': None,
                                                                    'clients': {}, 'users': {}}))

    def test_two_copy_server_addresses_stop_the_build(self):
        self.check(lambda f: f.apis.__setitem__('dupapi', {'name': 'primo-maps-sb-api', 'resources': {},
                                                           'responses': {}, 'stages': set()}))

    def test_two_copy_caches_stop_the_build(self):
        self.check(lambda f: f.dists.__setitem__('EDUP', f._dist('EDUP', 'primo-maps-sb-cache')))

    def test_two_copy_cache_access_settings_stop_the_build(self):
        self.check(lambda f: f.oacs.__setitem__('EOACDUP', 'primo-maps-sb-oac'))

    def test_two_copy_login_apps_stop_the_build(self):
        def add(f):
            pool = next(p for p in f.pools.values() if p['name'] == 'primo-maps-sb-users')
            pool['clients']['dupclient'] = {'ClientName': 'primo-maps-sb-spa-client'}
        self.check(add)


class ReviewRound3(unittest.TestCase):
    def test_route_changes_from_a_stopped_run_are_published_on_the_next(self):
        fake, _ = built()
        api = next(a for a in fake.apis.values() if a['name'] == 'primo-maps-sb-api')
        api['responses'].pop('DEFAULT_5XX')
        fake.functions['primo-maps-sb-getCsv']['policy'].clear()
        fake.fail_ops['add-permission'] = ('ExpiredTokenException', 'The security token included in the request is expired')
        code, out, _ = run(fake, 'build')
        self.assertEqual(code, 1, out)
        deployed = api['deployments']
        fake.fail_ops.clear()
        fake.calls.clear()
        code, out, _ = run(fake, 'build')
        self.assertEqual(code, 0, out)
        self.assertEqual(api['deployments'], deployed + 1, 'the change from the stopped run goes live')
        fake.calls.clear()
        run(fake, 'build')
        self.assertEqual(fake.writes(), [], 'and after that, nothing more')

    def test_a_taken_sign_in_page_name_gets_a_fresh_one(self):
        fake = FakeAws()
        fake.taken_domains = {'primo-maps-sb-auth-a1b2c3'}
        code, out, _ = run(fake, 'build')
        self.assertEqual(code, 0, out)
        pool = next(p for p in fake.pools.values() if p['name'] == 'primo-maps-sb-users')
        self.assertRegex(pool['domain'], r'^primo-maps-sb-auth-[0-9a-f]{6}$')
        self.assertNotEqual(pool['domain'], 'primo-maps-sb-auth-a1b2c3')
        self.assertIn(pool['domain'], out)

    def test_an_admin_account_not_yet_signed_in_is_reported_and_can_get_a_new_invite(self):
        fake, _ = built()
        fake.calls.clear()
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL)
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.writes(), [])
        self.assertIn('--resend-invite', out)
        code, out, _ = run(fake, 'build', '--admin-email', EMAIL, '--resend-invite')
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.resent, [EMAIL])
        self.assertNotIn(EMAIL, out)

    def test_account_numbers_are_hidden_in_stop_messages(self):
        fake, _ = built()
        doc = fake.roles['primo-maps-sb-lambda-role']['policies']['primo-maps-sb-access']
        doc['Statement'][4]['Resource'] = 'arn:aws:cognito-idp:us-east-1:111122223333:userpool/us-east-1_OLD'
        code, out, _ = run(fake, 'build')
        self.assertEqual(code, 1, out)
        self.assertIn('primo-maps-sb-access', out)
        self.assertNotIn(fake.acct, out)

    def test_account_numbers_are_hidden_in_error_text(self):
        fake = FakeAws()
        fake.fail_ops['list-buckets'] = ('AccessDenied', 'User: arn:aws:sts::123456789012:assumed-role/x/y is not '
                                         'authorized to perform: s3:ListAllMyBuckets')
        code, out, _ = run(fake, 'build')
        self.assertEqual(code, 1)
        self.assertIn('AccessDenied', out)
        self.assertNotIn('123456789012', out)


class DryRun(unittest.TestCase):
    def test_dry_run_changes_nothing_and_lists_every_piece(self):
        fake = FakeAws(with_live=True)
        code, out, _ = run(fake, 'build', '--dry-run', '--admin-email', EMAIL)
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.writes(), [])
        for piece in ['primo-maps-sb-assets-a1b2c3', 'primo-maps-sb-cache', 'primo-maps-sb-oac', 'primo-maps-sb-users',
                      'primo-maps-sb-spa-client', 'primo-maps-sb-auth-a1b2c3', 'primo-maps-sb-lambda-role',
                      'primo-maps-sb-getCsv', 'primo-maps-sb-validateStaging', 'primo-maps-sb-api',
                      '/api/users/{username}/reset-password', 'an admin test account']:
            self.assertIn(piece, out)
        self.assertIn('would create', out)
        self.assertIn('Practice mode', out)

    def test_dry_run_on_a_built_copy_says_nothing_to_create(self):
        fake, _ = built()
        fake.calls.clear()
        code, out, _ = run(fake, 'build', '--dry-run', '--admin-email', EMAIL)
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.writes(), [])
        self.assertIn('Nothing to create', out)


class Guards(unittest.TestCase):
    def test_refuses_any_write_that_mentions_a_live_piece(self):
        fake = FakeAws()
        aws = sandbox_aws.Aws(fake, dry=False, out=lambda s: None)
        aws.ours.add('primo-maps-sb-thing')
        for live in live_values():
            with self.assertRaises(sandbox_aws.SafetyError, msg=live):
                aws.write('s3api', 'put-bucket-policy', 'primo-maps-sb-thing',
                          {'bucket': 'primo-maps-sb-thing', 'policy': f'{{"x":"{live}"}}'})
        self.assertEqual(fake.calls, [])

    def test_refuses_a_write_wired_to_a_live_function_or_login_app(self):
        fake = FakeAws()
        aws = sandbox_aws.Aws(fake, dry=False, out=lambda s: None)
        aws.ours.add('res0001')
        for text in ['arn:aws:apigateway:us-east-1:lambda:path/2015-03-31/functions/'
                     'arn:aws:lambda:us-east-1:111122223333:function:primo-maps-putCsv/invocations',
                     'primo-maps-spa-client', 'primo-maps-web-client']:
            with self.assertRaises(sandbox_aws.SafetyError, msg=text):
                aws.write('apigateway', 'put-integration', 'res0001', {'rest-api-id': 'x', 'uri': text})
        self.assertEqual(fake.calls, [])
        practice = sandbox_aws.Aws(fake, dry=True, out=lambda s: None)
        practice.ours.add('res0001')
        practice.write('apigateway', 'put-integration', 'res0001',
                       {'uri': 'arn:aws:lambda:us-east-1:1:function:primo-maps-sb-putCsv'})  # the copy's own: allowed

    def test_a_long_error_cut_short_never_shows_part_of_an_account_number(self):
        for pad in range(480, 500):
            err = sandbox_aws.AwsError('iam', 'get-role', 'x' * pad + ' arn:aws:iam::123456789012:role/r')
            self.assertNotRegex(str(err), r'\d{4,}', pad)

    def test_refuses_a_write_to_something_not_named_for_the_copy(self):
        fake = FakeAws()
        aws = sandbox_aws.Aws(fake, dry=False, out=lambda s: None)
        for target in ['primo-maps-getCsv', 'some-other-bucket', 'primo-maps-sandbox-x', 'E123']:
            with self.assertRaises(sandbox_aws.SafetyError, msg=target):
                aws.write('lambda', 'delete-function', target, {'function-name': target})
        self.assertEqual(fake.calls, [])

    def test_function_list_matches_the_server_code(self):
        folder = sorted(f[:-4] for f in os.listdir(os.path.join(REPO, 'lambda'))
                        if f.endswith('.mjs') and re.search(r'export (const|async function) handler',
                                                            open(os.path.join(REPO, 'lambda', f)).read()))
        self.assertEqual(sorted(sandbox_aws.FUNCTIONS), folder)
        env = open(os.path.join(REPO, 'lambda', 'shared', 'environment.mjs')).read()
        listed = re.search(r'const FUNCTIONS = new Set\(\[(.*?)\]\)', env, re.S).group(1)
        self.assertEqual(sorted(re.findall(r"'(\w+)'", listed)), folder)


class Remove(unittest.TestCase):
    def test_asks_before_each_piece_and_no_deletes_nothing(self):
        fake, _ = built()
        fake.calls.clear()
        code, out, asked = run(fake, 'remove')
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.writes(), [])
        self.assertGreaterEqual(len(asked), 7)
        joined = '\n'.join(asked)
        for piece in ['primo-maps-sb-api', 'primo-maps-sb-lambda-role', 'primo-maps-sb-users',
                      'primo-maps-sb-assets-a1b2c3', 'primo-maps-sb-cache', '20 server functions', '20 log']:
            self.assertIn(piece, joined)

    def test_yes_to_all_removes_the_copy_and_leaves_live_alone(self):
        fake, _ = built()
        fake.buckets['primo-maps-sb-assets-a1b2c3']['objects'] = 5
        code, out, _ = run(fake, 'remove', answers=['y'] * 40)
        self.assertEqual(code, 0, out)
        # The cache must be switched off first; it is deleted on a later run.
        dist = next(d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache')
        self.assertFalse(dist['Enabled'])
        self.assertIn('run this again', out.lower())
        self.assertFalse([b for b in fake.buckets if b.startswith('primo-maps-sb-')])
        self.assertFalse([f for f in fake.functions if f.startswith('primo-maps-sb-')])
        self.assertFalse([g for g in fake.logs if 'primo-maps-sb-' in g])
        self.assertNotIn('primo-maps-sb-lambda-role', fake.roles)
        self.assertFalse([p for p in fake.pools.values() if p['name'] == 'primo-maps-sb-users'])
        self.assertFalse([a for a in fake.apis.values() if a['name'] == 'primo-maps-sb-api'])
        for live in (LIVE['bucket'],):
            self.assertIn(live, fake.buckets)
        self.assertIn(LIVE['pool'], fake.pools)
        self.assertIn(LIVE['role'], fake.roles)
        self.assertIn(LIVE['api'], fake.apis)
        self.assertIn(LIVE['distribution'], fake.dists)
        self.assertIn('primo-maps-getCsv', fake.functions)
        for svc, op, params in fake.writes():
            text = json.dumps(params)
            for live in live_values():
                self.assertNotIn(live, text, f'{svc} {op} mentions live {live}')
        # Later run, once the cache has settled: it and its access setting go.
        dist['Status'] = 'Deployed'
        code, out, _ = run(fake, 'remove', answers=['y'] * 5)
        self.assertEqual(code, 0, out)
        self.assertFalse([d for d in fake.dists.values() if d['Comment'] == 'primo-maps-sb-cache'])
        self.assertNotIn('primo-maps-sb-oac', fake.oacs.values())
        self.assertIn(LIVE['distribution'], fake.dists)

    def test_remove_dry_run_deletes_nothing_and_asks_nothing(self):
        fake, _ = built()
        fake.calls.clear()
        code, out, asked = run(fake, 'remove', '--dry-run')
        self.assertEqual(code, 0, out)
        self.assertEqual(fake.writes(), [])
        self.assertEqual(asked, [])
        self.assertIn('would delete', out)

    def test_nothing_to_remove(self):
        fake = FakeAws(with_live=True)
        code, out, asked = run(fake, 'remove')
        self.assertEqual(code, 0, out)
        self.assertEqual(asked, [])
        self.assertIn('Nothing of the practice copy', out)


if __name__ == '__main__':
    unittest.main()
