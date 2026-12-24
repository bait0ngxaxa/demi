# ADR-0044 — A platform ADMIN releases a stuck first activation

Accepted 2026-12-24. Builds on [ADR-0008](./0008-workforce-provisioning-and-activation.md), [ADR-0041](./0041-transactional-session-authorization.md) and [ADR-0043](./0043-transaction-retry-policy.md). It changes no schema and no rule about who may issue links.

## Context

Setting the first password claims the link, creates a Supabase identity and then finalizes the account. If the answer of Supabase is lost, or the clean-up fails, the claim stays closed on purpose. Until now nothing could open it again: the person got no new link and could not self-register. The recovery page reconciled password resets only.

## Decision

### One outcome: `RELEASED`

An ADMIN removes the provider identity of the failed attempt, closes the old links and returns the User to a clean `PROVISIONED` state. The normal flows then issue a new link. The release activates nothing and changes no relationship, role or Hospital, so an ended relationship or an inactive Hospital does not block it.

**Completing the activation instead is not possible.** The legal acceptance exists only in the request of the person and is recorded at finalization. The person was also never told that the activation succeeded.

### One definition of "stuck"

`src/modules/account-security/policies/stuck-first-activation-policy.ts` holds it as a Prisma `where` and as a pure function. The ADMIN list, the action and the Hospital screens all use it. It never includes an ADMIN or a Hospital onboarding applicant: `PROVISIONED` with a provider identity is their normal state, and deleting that identity would destroy a valid login. An unresolved reset belongs to the reset reconciliation.

### Settlement window

A claim counts as stopped 5 minutes after it started, the same time as the patient claim lease. Requests that create an identity, or remove it at once because its subject could not be stored, end after 30 seconds (`password-auth-provisioning-service.ts`), so none of them is still open by then. An aborted request stays an ambiguous outcome.

The delete after a failed finalization, in the workforce and patient activation services, has no such limit: it uses the shared Supabase admin client, which file storage uses too. A late delete is harmless. It targets only the subject of the failed attempt, and a new attempt gets a new subject.

### Order of the work

1. **Fence.** One transaction checks the session and the ADMIN role, takes the credential lock and marks every held activation. A late request can no longer finalize.
2. **Probe.** The provider is asked for the fixed login alias of the User and for the mapped subject. Then a second transaction confirms that the fence still holds and that no other User maps to the subject. A newer attempt always has another subject, so it cannot be deleted by mistake.
3. **Delete and confirm absent.** The login alias is fixed for each User. A leftover identity would make every later attempt fail, so a queued `ProviderIdentityCleanup` is not enough. A reset can use one, because it gets a new alias.
4. **Release.** One transaction repeats all checks, detaches `authSubject`, clears the claim fields and revokes the links. `revokedAt` alone would not help, because the credential gates also read revoked rows. A link that nobody used yet is revoked too.

### Failures

An unclear provider answer is audited as `PROVIDER_UNCONFIRMED`, a state that proves nothing as `UNRESOLVED`. Both keep the account closed and listed. Every step can run again safely.

## Consequences

- **Very late request.** The provider might still apply a request after the release. No User maps to that identity, so it gives no access. The next attempt fails on the alias, is quarantined and appears in the list again; a second release removes the identity.
- Hospital staff see that DEMI must act, instead of an activation that seems to run for ever.
- There is no automatic release and no command-line tool. An `UNRESOLVED` case still needs an operator ([ADMIN_RECOVERY](../operations/ADMIN_RECOVERY.md)).
