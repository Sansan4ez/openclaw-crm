import assert from "node:assert/strict";
import test from "node:test";
import { crmKeycloakProfile } from "../src/lib/crm-keycloak";

const user = { sub: "alex-id", email: "alex@example.test", preferred_username: "alex" };

test("only the exact CRM group is accepted", () => {
  for (const groups of [undefined, "openclaw-crm-users", [], ["skein-users"], ["/openclaw-crm-users"]]) {
    assert.equal(crmKeycloakProfile({ ...user, groups }), null);
  }
  assert.deepEqual(crmKeycloakProfile({ ...user, groups: ["skein-users", "openclaw-crm-users"] }), {
    id: user.sub, email: user.email, name: user.email, emailVerified: false,
  });
});

test("a group is not enough without a subject and email", () => {
  const groups = ["openclaw-crm-users"];
  assert.equal(crmKeycloakProfile({ ...user, groups, sub: "" }), null);
  assert.equal(crmKeycloakProfile({ ...user, groups, email: null }), null);
  assert.equal(crmKeycloakProfile(null), null);
});
