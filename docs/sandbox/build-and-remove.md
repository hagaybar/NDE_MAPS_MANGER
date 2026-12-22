> **Status:** Current · 2026-12-22 · issue 294 (parts 3 and 4 of issue 282).

# Building and removing the practice copy

Two commands, run by the owner in WSL with their own Amazon sign-in. They follow the blueprint
(`live-blueprint.md`) item by item.

## Build

1. Sign in to Amazon as usual (`aws sso login`).
2. Practice mode first. It only reads, and lists everything it would create:

   ```
   AWS_PROFILE=<your profile> scripts/sandbox/build-sandbox.sh --dry-run --admin-email <your email>
   ```

3. If the list looks right, the real run:

   ```
   AWS_PROFILE=<your profile> scripts/sandbox/build-sandbox.sh --admin-email <your email>
   ```

4. It ends with two blocks of settings: one for the server, one for the staff app. None of them
   is a secret. Paste them to the agent, who fills in the two settings files (the next issue).
5. Amazon emails your email a temporary password for the copy's admin test account. The account
   works once the copy's staff app is deployed. A temporary password lasts 7 days. If it runs out
   before you sign in, run the build again with `--resend-invite` added, for a new one.

What it creates, all named `primo-maps-sb-...`: a storage bucket, a cache with its public address,
a login pool with one login app and its sign-in page, a permission role that reaches only these,
the 20 server functions (holding a "not deployed yet" placeholder until the deploy), their log
groups (kept 30 days), and the server address with its routes. The bucket's and sign-in page's
names end in six random characters, chosen at creation, because Amazon needs them unique
worldwide. So practice mode shows a different ending than the real run makes.

Safe to run again: it finds what is already built and adds only what is missing. If it stops
halfway (a lost connection, an expired sign-in), run it again.

If a piece already exists but points at something else, it stops and says which piece. This
happens after a removal that was left half done, for example a cache still reading from a
storage bucket that was deleted. Remove that piece, then build again. It never repairs a piece
by changing it.

## The safety rules it enforces

- It changes Amazon only through one checked path. A command must be aimed at something named
  for the copy, and must not contain any live name or id. Otherwise the script stops before
  sending it.
- It never changes or deletes anything that already exists.
- It prints no secret and no account number. The login app has no secret.

## Remove

```
AWS_PROFILE=<your profile> scripts/sandbox/remove-sandbox.sh --dry-run
AWS_PROFILE=<your profile> scripts/sandbox/remove-sandbox.sh
```

It finds only copy-named things and asks before each piece; anything but `y` keeps that piece.
Amazon deletes a cache only after it has been switched off, which takes about 15 minutes, so the
first run switches the cache off and a second run deletes it.

## Choices made in the script (not in the blueprint)

- No web firewall on the copy's cache (the blueprint lists it as optional; it costs money).
- The CORS header is added to every error reply from the server address, not only server errors
  and timeouts: a wrong address (a "4xx" reply) shows in the browser as a real error, not as a
  CORS error.
- The copy's login app returns only to the copy's own address. Signing in from a developer's
  machine needs `http://localhost:8080/` added later, if wanted.
- The functions use the live app's Node version (20). If Amazon no longer accepts it for new
  functions, the script uses version 22 and says so. Live keeps running 20 until it is moved.
- Sign-in emails ignore capital letters on the copy ("Owner@..." and "owner@..." are one account).
  Amazon fixes this when the login pool is made; the export of live did not show live's setting.
- Public reading of `data/` and `maps/` straight from storage is allowed as on live. The two
  settings about old-style per-file permissions stay blocked, since the bucket does not use them.
