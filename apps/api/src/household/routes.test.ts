import { inviteCreatedSchema, type InviteCreated } from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, DAY, type Harness, type TestUser } from "../../test/harness";
import { householdInvites, households } from "../db/schema";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

async function invite(from: TestUser): Promise<InviteCreated & { token: string }> {
  const res = await h.post("/api/household/invites", undefined, from.cookies);
  expect(res.statusCode).toBe(201);
  const created = inviteCreatedSchema.parse(res.json());
  return { ...created, token: created.url.split("/invite/")[1]! };
}

function accept(token: string, as: TestUser) {
  return h.post(`/api/invites/${token}/accept`, undefined, as.cookies);
}

describe("household isolation", () => {
  it("gives each new user their own household, invisible to the other", async () => {
    const ana = await h.createUser("ana@example.com", "Ana");
    const ben = await h.createUser("ben@example.com", "Ben");

    const anaHousehold = (await h.get("/api/household", ana.cookies)).json();
    const benHousehold = (await h.get("/api/household", ben.cookies)).json();

    expect(anaHousehold.id).not.toBe(benHousehold.id);
    expect(anaHousehold.members.map((m: { email: string }) => m.email)).toEqual([
      "ana@example.com",
    ]);
    expect(benHousehold.members.map((m: { email: string }) => m.email)).toEqual([
      "ben@example.com",
    ]);
  });

  it("does not show another household's invitations", async () => {
    const ana = await h.createUser("ana@example.com");
    const ben = await h.createUser("ben@example.com");
    await invite(ana);

    expect((await h.get("/api/household/invites", ana.cookies)).json().invites).toHaveLength(1);
    expect((await h.get("/api/household/invites", ben.cookies)).json().invites).toHaveLength(0);
  });

  it("does not let another household revoke an invitation", async () => {
    const ana = await h.createUser("ana@example.com");
    const ben = await h.createUser("ben@example.com");
    const anaInvite = await invite(ana);

    const res = await h.app.inject({
      method: "DELETE",
      url: `/api/household/invites/${anaInvite.id}`,
      cookies: ben.cookies,
    });

    expect(res.statusCode).toBe(404);
    expect((await h.get(`/api/invites/${anaInvite.token}`)).statusCode).toBe(200);
  });

  it("requires a session for every household route", async () => {
    expect((await h.get("/api/household")).statusCode).toBe(401);
    expect((await h.get("/api/household/invites")).statusCode).toBe(401);
    expect((await h.post("/api/household/invites")).statusCode).toBe(401);
    expect((await h.post("/api/invites/some-token/accept")).statusCode).toBe(401);
    const del = await h.app.inject({
      method: "DELETE",
      url: "/api/household/invites/00000000-0000-4000-8000-000000000000",
    });
    expect(del.statusCode).toBe(401);
  });
});

describe("invitations", () => {
  it("returns a link once and stores only a hash of its secret", async () => {
    const ana = await h.createUser("ana@example.com", "Ana");
    const created = await invite(ana);

    expect(created.url).toMatch(/^https:\/\/app\.test\/invite\/[\w-]{40,}$/);
    expect(created.createdByName).toBe("Ana");
    const [row] = await h.db.select().from(householdInvites);
    expect(row?.tokenHash).not.toBe(created.token);

    const listed = (await h.get("/api/household/invites", ana.cookies)).json().invites[0];
    expect(listed).toEqual({
      id: created.id,
      createdByName: "Ana",
      expiresAt: created.expiresAt,
    });
  });

  it("shows the invited person whose household they are joining", async () => {
    const ana = await h.createUser("ana@example.com", "Ana");
    const { token } = await invite(ana);

    const preview = await h.get(`/api/invites/${token}`);
    expect(preview.json()).toEqual({
      householdId: ana.me.household.id,
      householdName: "Ana's household",
      invitedByName: "Ana",
    });
  });

  it("moves the invited user into the household and removes their empty one", async () => {
    const ana = await h.createUser("ana@example.com", "Ana");
    const ben = await h.createUser("ben@example.com", "Ben");
    const benOldHousehold = ben.me.household.id;
    const { token } = await invite(ana);

    const res = await accept(token, ben);

    expect(res.statusCode).toBe(200);
    expect(res.json().household.id).toBe(ana.me.household.id);
    const members = (await h.get("/api/household", ana.cookies)).json().members;
    expect(members.map((m: { displayName: string }) => m.displayName)).toEqual(["Ana", "Ben"]);
    expect(await h.db.select().from(households).where(eq(households.id, benOldHousehold))).toEqual(
      [],
    );
  });

  it("works only once", async () => {
    const ana = await h.createUser("ana@example.com");
    const ben = await h.createUser("ben@example.com");
    const cy = await h.createUser("cy@example.com");
    const { token } = await invite(ana);
    await accept(token, ben);

    expect((await accept(token, cy)).statusCode).toBe(400);
    expect((await h.get(`/api/invites/${token}`)).statusCode).toBe(404);
    expect((await h.get("/api/household", cy.cookies)).json().id).toBe(cy.me.household.id);
  });

  it("is a no-op for someone already in the household and stays usable", async () => {
    const ana = await h.createUser("ana@example.com");
    const ben = await h.createUser("ben@example.com");
    const { token } = await invite(ana);

    expect((await accept(token, ana)).statusCode).toBe(200);
    expect((await accept(token, ben)).statusCode).toBe(200);
    expect((await h.get("/api/household", ana.cookies)).json().members).toHaveLength(2);
  });

  it("keeps the old household when other members remain in it", async () => {
    const ana = await h.createUser("ana@example.com");
    const ben = await h.createUser("ben@example.com");
    const cy = await h.createUser("cy@example.com");
    await accept((await invite(ana)).token, ben); // Ana and Ben share a household
    await accept((await invite(cy)).token, ben); // Ben moves to Cy's

    const anaHousehold = (await h.get("/api/household", ana.cookies)).json();
    expect(anaHousehold.id).toBe(ana.me.household.id);
    expect(anaHousehold.members).toHaveLength(1);
    expect((await h.get("/api/household", cy.cookies)).json().members).toHaveLength(2);
  });

  it("expires after seven days", async () => {
    const ana = await h.createUser("ana@example.com");
    const ben = await h.createUser("ben@example.com");
    const { token } = await invite(ana);
    h.advance(8 * DAY);
    // The session outlives the invitation, so Ben can still try.
    expect((await accept(token, ben)).statusCode).toBe(400);
    expect((await h.get(`/api/invites/${token}`)).statusCode).toBe(404);
    expect((await h.get("/api/household/invites", ana.cookies)).json().invites).toHaveLength(0);
  });

  it("can be revoked by a member of the household", async () => {
    const ana = await h.createUser("ana@example.com");
    const ben = await h.createUser("ben@example.com");
    const created = await invite(ana);

    const res = await h.app.inject({
      method: "DELETE",
      url: `/api/household/invites/${created.id}`,
      cookies: ana.cookies,
    });

    expect(res.statusCode).toBe(204);
    expect((await accept(created.token, ben)).statusCode).toBe(400);
  });

  it("answers 400, not a server error, for a malformed invitation id", async () => {
    const ana = await h.createUser("ana@example.com");
    const res = await h.app.inject({
      method: "DELETE",
      url: "/api/household/invites/not-a-uuid",
      cookies: ana.cookies,
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects an unknown token", async () => {
    const ana = await h.createUser("ana@example.com");
    expect((await accept("no-such-token", ana)).statusCode).toBe(400);
    expect((await h.get("/api/invites/no-such-token")).statusCode).toBe(404);
  });
});
