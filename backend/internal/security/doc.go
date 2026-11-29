// Package security holds cross-cutting authorization suites (OWASP API1 / BOLA).
//
// Day 28 proves every customer route with an object id returns 404 when Bob
// uses Alice's id — never 403 — so existence is not leaked.
package security
