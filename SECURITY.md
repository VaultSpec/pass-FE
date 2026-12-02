# Security

VaultSpec Pass keeps people's passwords, so we take reports seriously and answer quickly.

## Reporting a vulnerability

Email **support@vaultspec.in** with "Security" in the subject, or open a
[private advisory](https://github.com/VaultSpec/pass-FE/security/advisories/new) on GitHub.
Please don't open a public issue.

Include what you found, how to reproduce it, and what an attacker could do with it. We'll reply within
3 working days and keep you updated until it's fixed. We're glad to credit you once a fix is out, unless
you'd rather stay anonymous.

## In scope

- The web app (pass.vaultspec.me) and its encryption: this repository, `web/`
- The protocol and its test vectors: `spec/`
- The Pass API at pass-api.vaultspec.in

The iPhone, iPad and Mac apps are in [pass-ios](https://github.com/VaultSpec/pass-ios) and the Android app in
[pass-android](https://github.com/VaultSpec/pass-android); report issues with them the same way.

## Please don't

- Access, change or delete data that isn't yours. Test with accounts you created.
- Run denial-of-service or automated scans that degrade the service for others.
- Use social engineering against VaultSpec staff or users.
