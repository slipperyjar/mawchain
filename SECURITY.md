# Security policy

MAW Chain is pre-launch software. The testnet and its bridge are federated test systems: test tokens have no value,
and nothing here should hold real funds.

## Reporting a vulnerability

Please do not open a public issue, discussion or pull request for a security problem.

Report it privately through GitHub: open the **Security** tab of this repository and choose **Report a
vulnerability**. Include what is affected (module, service, app or contract), how to reproduce it, and what an
attacker could do with it.

We aim to:

- confirm the report within 3 working days;
- share an assessment and a fix plan within 10 working days;
- credit you in the published advisory once the fix is live, unless you prefer not to be named.

## Scope

- the chain (`chain/`): modules, ante handlers, genesis and upgrade handlers;
- the bridge contracts (`contracts/`) and the attester (`services/bridge-attester`);
- the indexer, API and faucet (`services/`);
- the SDK and wallet packages (`packages/`) and the apps (`apps/`);
- the deployment templates (`infra/`).

Out of scope: findings that need a compromised operator machine, volumetric denial of service against public
endpoints, missing hardening headers without a working exploit, and the public test mnemonics and test keypairs
in this repository, which are labelled TEST ONLY on purpose.
