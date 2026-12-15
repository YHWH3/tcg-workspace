import { afterEach, describe, expect, it } from 'vitest';
import { auth, me } from '../worker/auth';
import { adminCenterApi } from '../worker/adminCenter';
import { computeTotpCode } from '../worker/totp';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';

let fx: AuditFixture | undefined;
afterEach(async () => {
  await fx?.dispose();
  fx = undefined;
});

async function setup() {
  fx = await openAuditFixture(
    [
      { id: 'owner1', role: 'admin' },
      { id: 'admin1', role: 'admin' },
      { id: 'member1', role: 'member' },
    ],
    {
      CRM_ENABLED: '1',
      WEBSITE_INGEST_ENABLED: '1',
      EXT_BOOKINGS_ENABLED: '1',
      CRM_ZOHO_MAIL_ENABLED: '1',
      AI_PROVIDER: 'none',
    },
  );
  await fx.db.batch([
    fx.db.prepare(
      `UPDATE users SET workspace_role = CASE id WHEN 'owner1' THEN 'owner' WHEN 'admin1' THEN 'admin' ELSE 'member' END`,
    ),
  ]);
}

async function reqAdmin(path: string, opts: { method?: string; actor?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = opts.token
    ? { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' }
    : fx!.auth(opts.actor ?? 'owner1');
  return adminCenterApi.request(
    path,
    {
      method: opts.method ?? 'GET',
      headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    },
    fx!.env,
    ctx,
  );
}

async function loginAs(username: string, password: string, extra: Record<string, string> = {}) {
  return auth.request(
    '/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, ...extra }),
    },
    fx!.env,
    ctx,
  );
}

describe('TCG Admin Center — server-side authorization, password lifecycle, non-escalation & MFA (D1)', () => {
  it('enforces server-side owner/admin authorization on all endpoints and rejects members and unauthenticated callers', async () => {
    await setup();
    const unauth = await adminCenterApi.request('/overview', { method: 'GET' }, fx!.env, ctx);
    expect(unauth.status).toBe(401);

    const memberDenied = await reqAdmin('/overview', { actor: 'member1' });
    expect(memberDenied.status).toBe(403);

    const memberUsersDenied = await reqAdmin('/users', { actor: 'member1' });
    expect(memberUsersDenied.status).toBe(403);

    const ownerOk = await reqAdmin('/overview', { actor: 'owner1' });
    expect(ownerOk.status).toBe(200);
    const ov = (await ownerOk.json()) as any;
    expect(ov.users.owners).toBe(1);
    expect(ov.users.admins).toBe(2);
    expect(ov.users.active).toBe(3);
  });

  it('creates users with temporary passwords, enforces expiry & mandatory password change, and enforces re-auth on admin resets', async () => {
    await setup();

    // 1. Owner creates a new member with a generated temporary password
    const createRes = await reqAdmin('/users', {
      method: 'POST',
      actor: 'owner1',
      body: {
        username: 'asha.nair',
        name: 'Asha Nair',
        email: 'asha@thecommonground.living',
        workspaceRole: 'member',
        requirePasswordChange: true,
        tempPasswordTtlHours: 24,
      },
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as any;
    expect(created.temporaryPassword).toBeTruthy();
    expect(created.mustChangePassword).toBe(true);
    const newUserId = created.user.id as string;

    // 2. Logging in with temporary password succeeds and flags mustChangePassword=true
    const login1 = await loginAs('asha.nair', created.temporaryPassword);
    expect(login1.status).toBe(200);
    const l1Json = (await login1.json()) as any;
    expect(l1Json.user.mustChangePassword).toBe(true);

    // 3. Expired temporary password is rejected with 403 temp_password_expired
    await fx!.db
      .prepare(`UPDATE users SET temp_password_expires_at = ? WHERE id = ?`)
      .bind(Date.now() - 10_000, newUserId)
      .run();
    const expiredLogin = await loginAs('asha.nair', created.temporaryPassword);
    expect(expiredLogin.status).toBe(403);
    expect(await expiredLogin.json()).toMatchObject({ code: 'temp_password_expired' });

    // Restore expiry so Asha can change her password via self-service /api/me/password
    await fx!.db
      .prepare(`UPDATE users SET temp_password_expires_at = ? WHERE id = ?`)
      .bind(Date.now() + 3600_000, newUserId)
      .run();

    // Weak password rejected by auth_policy (min 12 chars, mixed case, number)
    const weakPw = await me.request(
      '/password',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${l1Json.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current: created.temporaryPassword, next: 'short1A' }),
      },
      fx!.env,
      ctx,
    );
    expect(weakPw.status).toBe(400);

    // Strong password clears must_change_password and temp_password_expires_at
    const strongPw = await me.request(
      '/password',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${l1Json.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current: created.temporaryPassword, next: 'StrongNewPass2026!' }),
      },
      fx!.env,
      ctx,
    );
    expect(strongPw.status).toBe(200);

    const login2 = await loginAs('asha.nair', 'StrongNewPass2026!');
    expect(login2.status).toBe(200);
    const l2Json = (await login2.json()) as any;
    expect(l2Json.user.mustChangePassword).toBe(false);

    // 4. Admin-initiated password reset requires recent re-authentication
    const resetNoReauth = await reqAdmin(`/users/${newUserId}/reset-password`, {
      method: 'POST',
      actor: 'owner1',
      body: {},
    });
    expect(resetNoReauth.status).toBe(403);
    expect(await resetNoReauth.json()).toMatchObject({ error: 'reauth_required' });

    // Re-authenticate as owner1 (openAuditFixture default password is 'password123' — set known password via DB or check fixture)
    const { hashPassword, newSalt } = await import('../worker/password');
    const s = newSalt();
    const h = await hashPassword('OwnerSecretPass2026!', Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
    await fx!.db.prepare(`UPDATE users SET password_hash = ?, salt = ? WHERE id = 'owner1'`).bind(h, s).run();

    const reauthOk = await reqAdmin('/reauth', {
      method: 'POST',
      actor: 'owner1',
      body: { password: 'OwnerSecretPass2026!' },
    });
    expect(reauthOk.status).toBe(200);

    // Now reset succeeds, generates a new one-time temporary password, and revokes Asha's existing session!
    const resetOk = await reqAdmin(`/users/${newUserId}/reset-password`, {
      method: 'POST',
      actor: 'owner1',
      body: { requirePasswordChange: true },
    });
    expect(resetOk.status).toBe(200);
    const rJson = (await resetOk.json()) as any;
    expect(rJson.temporaryPassword).toBeTruthy();

    // Old session for Asha is revoked
    const staleMe = await me.request('/', { headers: { Authorization: `Bearer ${l2Json.token}` } }, fx!.env, ctx);
    expect(staleMe.status).toBe(401);
  });

  it('prevents privilege escalation, auto-granting finance/restricted capabilities to admins, and removal of the last owner', async () => {
    await setup();
    const { hashPassword, newSalt } = await import('../worker/password');
    const setPw = async (id: string, pw: string) => {
      const s = newSalt();
      const h = await hashPassword(pw, Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
      await fx!.db.prepare(`UPDATE users SET password_hash = ?, salt = ? WHERE id = ?`).bind(h, s, id).run();
    };
    await setPw('owner1', 'OwnerPass2026!!');
    await setPw('admin1', 'AdminPass2026!!');
    await reqAdmin('/reauth', { method: 'POST', actor: 'owner1', body: { password: 'OwnerPass2026!!' } });
    await reqAdmin('/reauth', { method: 'POST', actor: 'admin1', body: { password: 'AdminPass2026!!' } });

    // Non-owner admin CANNOT create an owner
    const createOwnerDenied = await reqAdmin('/users', {
      method: 'POST',
      actor: 'admin1',
      body: { username: 'rogueowner', name: 'Rogue', workspaceRole: 'owner' },
    });
    expect(createOwnerDenied.status).toBe(403);

    // Non-owner admin CANNOT reset owner's password
    const resetOwnerDenied = await reqAdmin('/users/owner1/reset-password', {
      method: 'POST',
      actor: 'admin1',
      body: {},
    });
    expect(resetOwnerDenied.status).toBe(403);

    // Non-owner admin CANNOT suspend or remove owner
    const suspendOwnerDenied = await reqAdmin('/users/owner1/status', {
      method: 'POST',
      actor: 'admin1',
      body: { action: 'suspend' },
    });
    expect(suspendOwnerDenied.status).toBe(403);

    // Non-owner admin CANNOT grant crm.capabilities.manage
    const capEscDenied = await reqAdmin('/users/member1/capabilities', {
      method: 'POST',
      actor: 'admin1',
      body: { capability: 'crm.capabilities.manage' },
    });
    expect(capEscDenied.status).toBe(403);

    // Promoting member1 to admin does NOT implicitly grant finance or restricted-data capabilities!
    const promoteRes = await reqAdmin('/users/member1', {
      method: 'PATCH',
      actor: 'owner1',
      body: { workspaceRole: 'admin' },
    });
    expect(promoteRes.status).toBe(200);
    const effRes = await reqAdmin('/users/member1/effective-access', { actor: 'owner1' });
    const eff = (await effRes.json()) as any;
    const heldSensitive = eff.capabilities.filter((c: any) => c.sensitive && c.held);
    expect(heldSensitive).toHaveLength(0);

    // Last active owner CANNOT demote/suspend/remove themselves
    const selfDemote = await reqAdmin('/users/owner1', {
      method: 'PATCH',
      actor: 'owner1',
      body: { workspaceRole: 'admin' },
    });
    expect(selfDemote.status).toBe(400);
    const selfRemove = await reqAdmin('/users/owner1/remove', {
      method: 'POST',
      actor: 'owner1',
      body: {},
    });
    expect(selfRemove.status).toBe(400);
  });

  it('supports safe account removal with record preservation & ownership reassignment, groups, sessions, and optional TOTP MFA', async () => {
    await setup();
    const { hashPassword, newSalt } = await import('../worker/password');
    const s = newSalt();
    const h = await hashPassword('OwnerPass2026!!', Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
    await fx!.db.prepare(`UPDATE users SET password_hash = ?, salt = ? WHERE id = 'owner1'`).bind(h, s).run();
    await reqAdmin('/reauth', { method: 'POST', actor: 'owner1', body: { password: 'OwnerPass2026!!' } });

    // Seed a task assigned to member1 and verify reassignment on safe removal
    await fx!.db
      .prepare(
        `INSERT INTO records (id, collection, data, field_ts, seq, space_id, updated_by, updated_at)
         VALUES ('task_m1', 'tasks', '{"boardId":"board-default","title":"Keep me","assigneeId":"member1"}', '{"title":1,"assigneeId":1}', 1, 'space-core', 'member1', 100)`,
      )
      .run();

    const remRes = await reqAdmin('/users/member1/remove', {
      method: 'POST',
      actor: 'owner1',
      body: { reassignToUserId: 'admin1', reason: 'left_team' },
    });
    expect(remRes.status).toBe(200);
    expect(await remRes.json()).toMatchObject({ ok: true, removed: true, recordsPreserved: true, reassignedTo: 'admin1', tasksReassigned: 1 });

    // Record is preserved and reassigned to admin1
    const taskRow = await fx!.db.prepare(`SELECT data FROM records WHERE id = 'task_m1'`).first<{ data: string }>();
    expect(JSON.parse(taskRow!.data).assigneeId).toBe('admin1');

    // Groups CRUD
    const gCreate = await reqAdmin('/groups', {
      method: 'POST',
      actor: 'owner1',
      body: { name: 'Rebirth Operations', kind: 'programme', programmeSlug: 'common-culture' },
    });
    expect(gCreate.status).toBe(201);
    const { id: grpId } = (await gCreate.json()) as { id: string };
    const gAdd = await reqAdmin(`/groups/${grpId}/members`, {
      method: 'POST',
      actor: 'owner1',
      body: { userId: 'admin1', role: 'lead' },
    });
    expect(gAdd.status).toBe(200);

    // Optional TOTP MFA enroll + login + recovery code + disable
    const setupMfa = await me.request('/mfa/setup', { method: 'POST', headers: fx!.auth('owner1') }, fx!.env, ctx);
    expect(setupMfa.status).toBe(200);
    const { secret } = (await setupMfa.json()) as { secret: string };
    const code = await computeTotpCode(secret);
    const enableMfa = await me.request(
      '/mfa/enable',
      {
        method: 'POST',
        headers: fx!.auth('owner1'),
        body: JSON.stringify({ code }),
      },
      fx!.env,
      ctx,
    );
    expect(enableMfa.status).toBe(200);
    const { recoveryCodes } = (await enableMfa.json()) as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(8);

    // Login without TOTP returns mfaRequired=true
    const needMfa = await loginAs('owner1', 'OwnerPass2026!!');
    expect(needMfa.status).toBe(401);
    expect(await needMfa.json()).toMatchObject({ mfaRequired: true });

    // Login with single-use recovery code succeeds and consumes it
    const withRec = await loginAs('owner1', 'OwnerPass2026!!', { recoveryCode: recoveryCodes[0]! });
    expect(withRec.status).toBe(200);

    // Disable MFA cleanly
    const disMfa = await me.request(
      '/mfa/disable',
      {
        method: 'POST',
        headers: fx!.auth('owner1'),
        body: JSON.stringify({ password: 'OwnerPass2026!!' }),
      },
      fx!.env,
      ctx,
    );
    expect(disMfa.status).toBe(200);
  });
});

it('shows observed integration counts by live source and excludes resolved reviews and test observations', async () => {
  await setup();
  const { db } = fx!;
  await db.batch([
    db.prepare("INSERT INTO crm_ext_sources(source_system,environment,state,last_received_at) VALUES ('rebirth-booking','live','active',1234)"),
    db.prepare(`INSERT INTO crm_ext_quarantine
      (id,source_system,environment,external_id,revision,payload_hash,reason,received_at,state)
      VALUES ('a','rebirth-booking','live','b',2,'hash','revision_conflict',12,'resolved'),
             ('b','rebirth-booking','test','b',2,'hash','revision_conflict',12,'open')`),
    db.prepare(`INSERT INTO crm_merchant_evidence(mode,kind,id,currency,amount_minor,created_at,observed_at)
      VALUES ('live','payment','pay_A','INR',100,1,1),('test','payment','pay_B','INR',100,1,1)`),
  ]);
  const res = await reqAdmin('/integrations');
  expect(res.status).toBe(200);
  const { integrations } = await res.json() as { integrations: { id: string; historicalCoverage: string; lastError: string | null }[] };
  const rebirth = integrations.find(item => item.id === 'rebirth')!;
  expect(rebirth.historicalCoverage).toContain('0 attendees');
  expect(rebirth.lastError).toBeNull();
  expect(integrations.find(item => item.id === 'razorpay')?.historicalCoverage).toContain('1 live payment attempts');
});

describe('Google sign-in approval', () => {
  it('adds a Google-only person, refuses a second account for one address, and guards email changes', async () => {
    await setup();
    const created = await reqAdmin('/users', { method: 'POST', actor: 'admin1', body: { username: 'asha', name: 'Asha', email: 'Asha.N@gmail.com', workspaceRole: 'member', signIn: 'google' } });
    expect(created.status).toBe(201);
    const body = (await created.json()) as any;
    expect(body.temporaryPassword).toBeNull();
    expect(body.mustChangePassword).toBe(false);
    expect(body.user.email).toBe('asha.n@gmail.com');

    // Google-only needs the address.
    expect((await reqAdmin('/users', { method: 'POST', actor: 'admin1', body: { username: 'nomail', name: 'No', workspaceRole: 'member', signIn: 'google' } })).status).toBe(400);
    // One Google account, one person (Gmail dots ignored).
    const dup = await reqAdmin('/users', { method: 'POST', actor: 'admin1', body: { username: 'asha2', name: 'Asha 2', email: 'ashan@gmail.com', workspaceRole: 'member', signIn: 'google' } });
    expect(dup.status).toBe(409);
    expect(((await dup.json()) as any).error).toMatch(/already used/);

    // Changing who can sign in as someone needs a fresh password confirmation.
    const change = await reqAdmin('/users/member1', { method: 'PATCH', actor: 'admin1', body: { email: 'member@gmail.com' } });
    expect(change.status).toBe(403);
    expect(await change.json()).toMatchObject({ error: 'reauth_required' });
    // A name-only edit does not.
    expect((await reqAdmin('/users/member1', { method: 'PATCH', actor: 'admin1', body: { name: 'Member One' } })).status).toBe(200);
    // Taking another person's address is refused even after confirming.
    const { hashPassword, newSalt } = await import('../worker/password');
    const s = newSalt();
    await fx!.db.prepare(`UPDATE users SET password_hash = ?, salt = ? WHERE id = 'admin1'`).bind(await hashPassword('AdminPass2026!!', Uint8Array.from(atob(s), (c) => c.charCodeAt(0))), s).run();
    expect((await reqAdmin('/reauth', { method: 'POST', actor: 'admin1', body: { password: 'AdminPass2026!!' } })).status).toBe(200);
    expect((await reqAdmin('/users/member1', { method: 'PATCH', actor: 'admin1', body: { email: 'asha.n@gmail.com' } })).status).toBe(409);
    expect((await reqAdmin('/users/member1', { method: 'PATCH', actor: 'admin1', body: { email: 'member@gmail.com' } })).status).toBe(200);
  });

  it('still counts Google-only people against the seat limit', async () => {
    await setup();
    for (let i = 0; i < 4; i++) {
      expect((await reqAdmin('/users', { method: 'POST', actor: 'admin1', body: { username: `person${i}`, name: `P${i}`, email: `person${i}@gmail.com`, workspaceRole: 'member', signIn: 'google' } })).status).toBe(201);
    }
    const full = await reqAdmin('/users', { method: 'POST', actor: 'admin1', body: { username: 'person9', name: 'P9', email: 'person9@gmail.com', workspaceRole: 'member', signIn: 'google' } });
    expect(full.status).toBe(409);
    expect(((await full.json()) as any).error).toMatch(/seat limit/i);
  });

  it('lets a removed person be added back with the same Google email', async () => {
    await setup();
    const { hashPassword, newSalt } = await import('../worker/password');
    const salt = newSalt();
    await fx!.db.prepare(`UPDATE users SET password_hash = ?, salt = ? WHERE id = 'admin1'`).bind(await hashPassword('AdminPass2026!!', Uint8Array.from(atob(salt), (c) => c.charCodeAt(0))), salt).run();
    await fx!.db.prepare(`UPDATE users SET email = 'back@gmail.com', disabled_at = 1, deleted_at = 1 WHERE id = 'member1'`).run();
    const again = await reqAdmin('/users', { method: 'POST', actor: 'admin1', body: { username: 'backagain', name: 'Back', email: 'Back@gmail.com', workspaceRole: 'member', signIn: 'google' } });
    expect(again.status).toBe(201);
    expect(await fx!.db.prepare(`SELECT email FROM users WHERE id = 'member1'`).first('email')).toBeNull();
    // Editing someone onto a removed person's address works the same way.
    await fx!.db.prepare(`UPDATE users SET email = 'old@gmail.com' WHERE id = 'member1'`).run();
    expect((await reqAdmin('/reauth', { method: 'POST', actor: 'admin1', body: { password: 'AdminPass2026!!' } })).status).toBe(200);
    expect((await reqAdmin('/users/admin1', { method: 'PATCH', actor: 'admin1', body: { email: 'old@gmail.com' } })).status).toBe(200);
  });
});
