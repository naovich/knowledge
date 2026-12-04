# What separate Knowledge data roots prove

The API integration test starts two loopback Knowledge instances in one Node
process with two distinct temporary private directories (mode 0700). It uses
synthetic data, no credentials. Each receives normal workspace, library, study
note, reading, and source requests. Reads with the other fixture's known source
or scoped notion/note identifiers are unavailable. Independent edits advance
their own revisions; exports contain the expected local data only.

An export link is a short-lived capability held in the serving instance's
memory, not a workspace login. The test verifies its ten-minute advertised
expiry, that the other instance cannot serve it, and that restarting one
instance retires only that instance's links without deleting its library.

This is a pilot readiness proof for E13-US08/E15-US13, not an implementation of
accounts, roles, authenticated users, tenant selection, same-root isolation, or
production deployment. Configuration and OS access decide who can access a
directory. Two separately configured roots and trusted local clients are the
condition being tested. Do not claim that a loopback port or an export URL
protects one local user from another. A deployed multi-user service still
requires its own authorization model and tenant-scoped verification.
