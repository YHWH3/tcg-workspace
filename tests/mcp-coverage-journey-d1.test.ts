// MCP coverage journey: a connected AI client turns a document into structured
// Workspace data and arranges it, using only MCP tools — attach a file, read its
// text, build databases/fields/records/relations/views, reorder and move items,
// and leave a disabled automation draft for a person to switch on.
// Real Miniflare D1 with every migration; Workers AI is a local stub (never a
// real provider). Significant writes go through the production preview +
// authenticated human approval route (fixtureHumanStep).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';
import { fixtureHumanStep } from './humanMcp';
import type { Env } from '../worker/auth';

type Result = { content: { text: string }[]; isError?: boolean };
type Schema = { parse(input: unknown): Record<string, unknown> };
const registry = vi.hoisted(() => new Map<string, { input: Schema; run(input: Record<string, unknown>): Promise<Result> }>());
vi.mock('@modelcontextprotocol/server', () => ({
  McpServer: class {
    registerTool(name: string, meta: { inputSchema: Schema }, run: (input: Record<string, unknown>) => Promise<Result>) {
      registry.set(name, { input: meta.inputSchema, run });
    }
    registerPrompt() {}
    registerResource() {}
  },
  ResourceTemplate: class {},
}));
vi.mock('agents/mcp/server', () => ({ createMcpHandler: vi.fn() }));
vi.mock('../worker/events', async (original) => ({ ...(await original<typeof import('../worker/events')>()), scheduleOutbox: vi.fn() }));

import { createWorkspaceServer } from '../worker/mcp';
import { withD1Budget, d1BudgetRemaining } from '../worker/d1budget';

let fixture: AuditFixture;
const toMarkdown = vi.fn(async (doc: { name: string; blob: Blob }) => ({
  id: 'x', name: doc.name, mimeType: 'application/pdf', format: 'markdown' as const, tokens: 40,
  data: '# Supplier list\n\n| Supplier | City | Category | Annual spend |\n|---|---|---|---|\n| Northwind Paper | Kochi | Print | 1200 |\n| Blue Loom | Chennai | Textiles | 5400 |\n| Hillside Tea | Munnar | Catering | 800 |\n',
}));

beforeAll(async () => {
  fixture = await openAuditFixture();
  const rows = [
    { id: 'intake', collection: 'boards', data: { name: 'Intake', kind: 'records', fields: [] } },
    { id: 'intake-1', collection: 'tasks', data: { boardId: 'intake', title: 'Supplier PDF from finance', createdAt: 1 } },
    { id: 'notes', collection: 'pages', data: { title: 'Supplier notes', parentId: null, order: 'a0' } },
    { id: 'notes-child', collection: 'pages', data: { title: 'Kochi visit', parentId: 'notes', order: 'a0' } },
    { id: 'other-page', collection: 'pages', data: { title: 'Elsewhere', parentId: null, order: 'a1' } },
    { id: 'blk-1', collection: 'blocks', data: { pageId: 'notes', type: 'text', text: 'one', order: 'a0' } },
    { id: 'blk-2', collection: 'blocks', data: { pageId: 'notes', type: 'text', text: 'two', order: 'a1' } },
    { id: 'blk-3', collection: 'blocks', data: { pageId: 'notes', type: 'text', text: 'three', order: 'a2' } },
  ];
  await fixture.db.batch(rows.map((row, i) => fixture.db.prepare(
    "INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES(?,?,?,'{}',?,'space-core')",
  ).bind(row.id, row.collection, JSON.stringify(row.data), i + 1)));
});
afterAll(async () => { await fixture?.dispose(); });

async function tool(name: string, input: Record<string, unknown>, opts: { env?: Partial<Env>; assistant?: boolean; human?: boolean; user?: string } = {}) {
  const env = withD1Budget({ ...fixture.env, ...opts.env } as Env, 45);
  createWorkspaceServer({
    env, ectx: ctx, userId: opts.user ?? 'alice', userRole: (opts.user ?? 'alice') === 'alice' ? 'admin' : 'member', clientName: 'Coverage test', origin: 'https://localhost',
    userByKey: new Map(), userNameById: new Map(), pageTitleById: new Map(), recordTitleById: new Map(), recordIdByTitle: new Map(),
    pageIdByTitle: new Map(), cachesReady: false, warnings: [], cs: null, toolName: '',
    ...(opts.assistant ? { assistant: { provider: 'local-test', model: 'simulated' } } : {}),
  } as never);
  const handler = registry.get(name);
  if (!handler) throw new Error(`tool ${name} is not registered`);
  const args = handler.input.parse(input);
  let result = await handler.run(args);
  if (opts.human) result = await fixtureHumanStep(fixture.env, 'alice', name, args, result);
  return { ...result, data: JSON.parse(result.content[0].text) as Record<string, any> };
}
const ok = (r: { isError?: boolean; data: unknown }) => expect(r.isError, JSON.stringify(r.data)).not.toBe(true);
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const PDF = '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n';

describe('MCP coverage journey', () => {
  let pdfId = '';

  it('attaches caller-held bytes to a record, stored like an upload', async () => {
    const r = await tool('attach_file', { parentType: 'record', parentId: 'intake-1', name: 'suppliers.pdf', contentBase64: b64(PDF), requestId: 'attach-suppliers' });
    ok(r);
    pdfId = r.data.id;
    expect(r.data).toMatchObject({ mime: 'application/pdf', kind: 'pdf', size: PDF.length, parentType: 'record' });
    const stored = await fixture.db.prepare('SELECT complete,size,mime FROM files WHERE id=?').bind(pdfId).first<{ complete: number; size: number; mime: string }>();
    expect(stored).toMatchObject({ complete: 1, size: PDF.length, mime: 'application/pdf' });
    const listed = await tool('list_attachments', { recordId: 'intake-1' });
    expect(listed.data.attachments.map((x: { id: string }) => x.id)).toContain(pdfId);
    const cs = await fixture.db.prepare("SELECT tool FROM changesets WHERE id=?").bind(r.data.changesetId).first<{ tool: string }>();
    expect(cs?.tool).toBe('attach_file');
  });

  it('refuses invalid bytes, missing parents and the embedded assistant', async () => {
    expect((await tool('attach_file', { parentType: 'record', parentId: 'intake-1', name: 'x.txt', contentBase64: 'not*base64' })).data.error).toMatch(/base64/);
    expect((await tool('attach_file', { parentType: 'record', parentId: 'nope', name: 'x.txt', contentBase64: b64('hi') })).data.error).toBe('record not found');
    expect((await tool('attach_file', { parentType: 'record', parentId: 'intake-1', name: 'x.txt', contentBase64: b64('hi') }, { assistant: true })).data.error).toBe('assistant_requires_human_workspace_action');
  });

  it('keeps one attachment inside a single MCP message (4 MiB transport limit)', async () => {
    const handler = registry.get('attach_file')!;
    // Over the schema bound: refused before the handler runs.
    expect(() => handler.input.parse({ parentType: 'record', parentId: 'intake-1', name: 'big.bin', contentBase64: 'A'.repeat(4_000_100) })).toThrow();
    // Within the schema bound but over 3 MB decoded: refused by the handler, nothing stored.
    const before = (await fixture.db.prepare('SELECT COUNT(*) n FROM files').first<{ n: number }>())!.n;
    const tooBig = await tool('attach_file', { parentType: 'record', parentId: 'intake-1', name: 'big.bin', contentBase64: Buffer.alloc(3_000_001, 7).toString('base64') });
    expect(tooBig.data.error).toMatch(/max 3 MB/);
    expect((await fixture.db.prepare('SELECT COUNT(*) n FROM files').first<{ n: number }>())!.n).toBe(before);
    const atLimit = await tool('attach_file', { parentType: 'record', parentId: 'intake-1', name: 'limit.bin', contentBase64: Buffer.alloc(3_000_000, 7).toString('base64') });
    ok(atLimit);
    expect(atLimit.data.size).toBe(3_000_000);
  });

  it('reads PDF text only when document conversion is switched on, with image description off', async () => {
    expect((await tool('read_attachment_text', { fileId: pdfId })).data.error).toBe('document_text_extraction_off');
    expect(toMarkdown).not.toHaveBeenCalled();
    const r = await tool('read_attachment_text', { fileId: pdfId }, { env: { DOCUMENT_TEXT: 'on', AI: { toMarkdown } as never } });
    ok(r);
    expect(r.data).toMatchObject({ source: 'document', nextOffset: null, trust: { untrusted: true } });
    expect(r.data.text).toContain('Northwind Paper');
    expect(toMarkdown).toHaveBeenCalledTimes(1);
    const [doc, options] = toMarkdown.mock.calls[0] as unknown as [{ name: string }, { conversionOptions: { pdf: { images: { convert: boolean } } } }];
    expect(doc.name).toBe('attachment.pdf');
    expect(options.conversionOptions.pdf.images.convert).toBe(false);
  });

  it('reads plain-text attachments directly and pages long text', async () => {
    const csv = 'Supplier,City\n' + Array.from({ length: 200 }, (_, i) => `Supplier ${i},City ${i}`).join('\n');
    const a = await tool('attach_file', { parentType: 'record', parentId: 'intake-1', name: 'suppliers.csv', contentBase64: b64(csv) });
    ok(a);
    expect(a.data.mime).toBe('text/csv');
    const first = await tool('read_attachment_text', { fileId: a.data.id, maxChars: 1000 });
    ok(first);
    expect(first.data).toMatchObject({ source: 'text', offset: 0, totalChars: csv.length, nextOffset: 1000 });
    const next = await tool('read_attachment_text', { fileId: a.data.id, offset: first.data.nextOffset, maxChars: 100000 });
    expect(first.data.text + next.data.text).toBe(csv);
    expect(next.data.nextOffset).toBeNull();
    const img = await tool('attach_file', { parentType: 'record', parentId: 'intake-1', name: 'logo.png', contentBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') });
    expect((await tool('read_attachment_text', { fileId: img.data.id })).data.error).toBe('unsupported_attachment_type');
  });

  let suppliersDb = '';
  let citiesDb = '';
  it('builds related databases, records, relations and a view from the extracted table', async () => {
    const cities = await tool('create_database', { name: 'Cities', kind: 'records', fields: [{ name: 'State', type: 'text' }] });
    ok(cities);
    citiesDb = cities.data.id ?? cities.data.databaseId;
    const suppliers = await tool('create_database', {
      name: 'Suppliers', kind: 'tasks', stages: ['Prospect', 'Active', 'Paused'],
      fields: [
        { name: 'Category', type: 'select', options: ['Print', 'Textiles', 'Catering'] },
        { name: 'Annual spend', type: 'number', format: 'currency', currency: 'INR' },
        { name: 'City', type: 'relation', target: citiesDb, twoWay: true, reverseName: 'Suppliers', single: true },
      ],
    });
    ok(suppliers);
    suppliersDb = suppliers.data.id ?? suppliers.data.databaseId;
    ok(await tool('create_records', { databaseId: citiesDb, records: [{ title: 'Kochi', fields: { State: 'Kerala' } }, { title: 'Chennai', fields: { State: 'Tamil Nadu' } }, { title: 'Munnar', fields: { State: 'Kerala' } }] }));
    const made = await tool('create_records', {
      databaseId: suppliersDb,
      records: [
        { title: 'Northwind Paper', stage: 'Active', fields: { Category: 'Print', 'Annual spend': 1200 }, relations: { City: ['Kochi'] } },
        { title: 'Blue Loom', stage: 'Active', fields: { Category: 'Textiles', 'Annual spend': 5400 }, relations: { City: ['Chennai'] } },
        { title: 'Hillside Tea', stage: 'Active', fields: { Category: 'Catering', 'Annual spend': 800 }, relations: { City: ['Munnar'] } },
      ],
    });
    ok(made);
    const view = await tool('add_view', { databaseId: suppliersDb, name: 'Biggest spend', type: 'table', sorts: [{ field: 'Annual spend', dir: 'desc' }] });
    ok(view);
    const q = await tool('query_records', { databaseId: suppliersDb, viewId: view.data.id ?? view.data.viewId });
    ok(q);
    expect(q.data.rows.map((r: { title: string }) => r.title)).toEqual(['Blue Loom', 'Northwind Paper', 'Hillside Tea']);
    // Relations to records read back as titles, in both directions (two-way field).
    expect(q.data.rows.map((r: { fields: Record<string, unknown> }) => r.fields.City)).toEqual([['Chennai'], ['Kochi'], ['Munnar']]);
    const north = await tool('get_record', { recordId: q.data.rows[1].id });
    expect(north.data.record.relations.City).toEqual([{ id: expect.any(String), title: 'Kochi' }]);
    const kochi = (await tool('query_records', { databaseId: citiesDb, filters: [{ field: 'title', op: 'is', value: 'Kochi' }] })).data.rows[0];
    expect(kochi.fields.Suppliers).toEqual(['Northwind Paper']);
  });

  it('adds a large import directly and replays the same request without duplicates', async () => {
    const records = Array.from({ length: 30 }, (_, i) => ({ title: `Imported supplier ${i + 1}`, stage: 'Prospect' }));
    const done = await tool('create_records', { databaseId: suppliersDb, records, requestId: 'bulk-suppliers' });
    ok(done);
    expect(done.data.humanApprovalRequired).toBeUndefined();
    expect(done.data.created).toHaveLength(30);
    ok(await tool('create_records', { databaseId: suppliersDb, records, requestId: 'bulk-suppliers' }));
    const n = await fixture.db.prepare("SELECT COUNT(*) n FROM records WHERE collection='tasks' AND json_extract(data,'$.boardId')=? AND json_extract(data,'$.title') LIKE 'Imported supplier %'").bind(suppliersDb).first<{ n: number }>();
    expect(n?.n).toBe(30);
  });

  it('reorders records within a stage and moves them between stages', async () => {
    const rows = (await tool('query_records', { databaseId: suppliersDb, limit: 200 })).data.rows as { id: string; title: string }[];
    const byTitle = new Map(rows.map((r) => [r.title, r.id]));
    const hillside = byTitle.get('Hillside Tea')!;
    const north = byTitle.get('Northwind Paper')!;
    ok(await tool('move_item', { type: 'record', id: hillside, beforeId: north }));
    const order = async () => (await fixture.db.prepare("SELECT id, json_extract(data,'$.order') o FROM records WHERE collection='tasks' AND json_extract(data,'$.boardId')=? AND json_extract(data,'$.status')=(SELECT json_extract(data,'$.status') FROM records WHERE id=?)").bind(suppliersDb, north).all<{ id: string; o: string }>()).results
      .sort((a, b) => (a.o < b.o ? -1 : a.o > b.o ? 1 : 0)).map((r) => r.id);
    const after = await order();
    expect(after.indexOf(hillside)).toBe(after.indexOf(north) - 1);
    const moved = await tool('move_item', { type: 'record', id: hillside, stage: 'Paused' });
    ok(moved);
    const paused = (await tool('get_record', { recordId: hillside })).data;
    expect(JSON.stringify(paused)).toMatch(/Paused/);
    expect((await tool('move_item', { type: 'record', id: hillside, stage: 'Nowhere' })).data.error).toMatch(/not a stage/);
    expect((await tool('move_item', { type: 'record', id: hillside, beforeId: 'missing' })).data.error).toMatch(/not a sibling/);
  });

  it('moves pages in the tree and rejects page cycles (including edit_page)', async () => {
    ok(await tool('move_item', { type: 'page', id: 'other-page', beforeId: 'notes' }));
    const roots = (await fixture.db.prepare("SELECT id, json_extract(data,'$.order') o FROM records WHERE collection='pages' AND json_extract(data,'$.parentId') IS NULL").all<{ id: string; o: string }>()).results;
    const sorted = roots.sort((a, b) => (a.o < b.o ? -1 : 1)).map((r) => r.id);
    expect(sorted.indexOf('other-page')).toBeLessThan(sorted.indexOf('notes'));
    ok(await tool('move_item', { type: 'page', id: 'other-page', parentId: 'notes-child' }));
    expect((await tool('move_item', { type: 'page', id: 'notes', parentId: 'other-page' })).data.error).toMatch(/cycle/);
    expect((await tool('edit_page', { pageId: 'notes', parentId: 'notes-child' })).data.error).toMatch(/cycle/);
    expect((await tool('edit_page', { pageId: 'notes', parentId: 'notes' })).data.error).toMatch(/cycle/);
    const parent = await fixture.db.prepare("SELECT json_extract(data,'$.parentId') p FROM records WHERE id='notes'").first<{ p: string | null }>();
    expect(parent?.p).toBeNull();
  });

  it('reorders blocks and moves a block (with its attachment) to another page', async () => {
    ok(await tool('move_item', { type: 'block', id: 'blk-3', beforeId: 'blk-1' }));
    const page = await tool('get_page', { pageId: 'notes' });
    expect(page.data.markdown.indexOf('three')).toBeLessThan(page.data.markdown.indexOf('one'));
    const att = await tool('attach_file', { parentType: 'block', parentId: 'blk-2', name: 'note.md', contentBase64: b64('# Note') });
    ok(att);
    ok(await tool('move_item', { type: 'block', id: 'blk-2', pageId: 'other-page' }));
    const moved = await fixture.db.prepare("SELECT json_extract(data,'$.pageId') p FROM records WHERE id='blk-2'").first<{ p: string }>();
    expect(moved?.p).toBe('other-page');
    const file = await fixture.db.prepare("SELECT json_extract(data,'$.parentId') p FROM records WHERE id=?").bind(att.data.id).first<{ p: string }>();
    expect(file?.p).toBe('blk-2');
    expect((await tool('move_item', { type: 'block', id: 'blk-1', pageId: 'nowhere' })).data.error).toMatch(/not found/);
  });

  it('saves a disabled automation draft that only a person can switch on', async () => {
    const draft = await tool('save_automation_draft', {
      databaseId: suppliersDb, name: 'Tell Alice about paused suppliers',
      trigger: { kind: 'stage_changed', to: 'Paused' },
      actions: [{ type: 'notify', userIds: ['alice'], message: '{{title}} was paused' }],
    });
    ok(draft);
    expect(draft.data).toMatchObject({ enabled: false, url: `https://localhost/automations/${suppliersDb}` });
    const listed = await tool('list_automations', {});
    expect(listed.data.automations.find((x: { id: string }) => x.id === draft.data.id)).toMatchObject({ enabled: false, trigger: 'stage_changed' });
    const invalid = await tool('save_automation_draft', { databaseId: suppliersDb, name: 'Bad', trigger: { kind: 'stage_changed', to: 'no-such-stage' }, actions: [{ type: 'notify', userIds: ['ghost'], message: 'x' }] });
    expect(invalid.data.error).toBe('automation_validation');
    const rev = (await fixture.db.prepare('SELECT seq FROM records WHERE id=?').bind(draft.data.id).first<{ seq: number }>())!.seq;
    ok(await tool('save_automation_draft', { databaseId: suppliersDb, automationId: draft.data.id, expectedRev: rev, name: 'Renamed draft', trigger: { kind: 'record.created' }, actions: [{ type: 'set_field', fieldKey: 'priority', value: 'high' }] }));
    await fixture.db.prepare("UPDATE records SET data=json_set(data,'$.enabled',json('true')) WHERE id=?").bind(draft.data.id).run();
    const rev2 = (await fixture.db.prepare('SELECT seq FROM records WHERE id=?').bind(draft.data.id).first<{ seq: number }>())!.seq;
    expect((await tool('save_automation_draft', { databaseId: suppliersDb, automationId: draft.data.id, expectedRev: rev2, name: 'x', trigger: { kind: 'record.created' }, actions: [{ type: 'set_field', fieldKey: 'priority', value: 'low' }] })).data.error).toMatch(/enabled automations/);
  });

  it('keeps unreadable attachments invisible once permissions are on', async () => {
    await fixture.db.prepare("INSERT INTO spaces(id,name,created_at) VALUES('space-hidden','Hidden',0)").run();
    await fixture.db.batch([
      // A record's space comes from its database (kernel graph), so the database is hidden too.
      fixture.db.prepare("INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES('hidden-db','boards',?,'{}',899,'space-hidden')").bind(JSON.stringify({ name: 'Hidden', kind: 'records', fields: [] })),
      fixture.db.prepare("INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES('hidden-rec','tasks',?,'{}',900,'space-hidden')").bind(JSON.stringify({ boardId: 'hidden-db', title: 'Hidden' })),
      fixture.db.prepare("INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES('hidden-file','files',?,'{}',901,'space-hidden')").bind(JSON.stringify({ name: 'secret.txt', mime: 'text/plain', kind: 'file', parentType: 'task', parentId: 'hidden-rec' })),
      fixture.db.prepare("INSERT INTO files(id,uploaded_by,created_at,complete,mime,size,chunks) VALUES('hidden-file','alice',0,1,'text/plain',6,1)"),
      fixture.db.prepare("INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES('hidden-page','pages',?,'{}',902,'space-hidden')").bind(JSON.stringify({ title: 'Hidden page', parentId: null, order: 'z0' })),
      fixture.db.prepare("INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES('hidden-blk-1','blocks',?,'{}',903,'space-hidden')").bind(JSON.stringify({ pageId: 'hidden-page', type: 'text', text: 'a', order: 'a0' })),
      fixture.db.prepare("INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES('hidden-blk-2','blocks',?,'{}',904,'space-hidden')").bind(JSON.stringify({ pageId: 'hidden-page', type: 'text', text: 'b', order: 'a1' })),
      fixture.db.prepare("INSERT INTO file_chunks(file_id,idx,data) VALUES('hidden-file',0,?)").bind(new TextEncoder().encode('secret')),
      fixture.db.prepare("UPDATE users SET workspace_role='member' WHERE id='bob'"),
      fixture.db.prepare('UPDATE access_state SET enabled=1 WHERE id=1'),
    ]);
    try {
      // bob is an ordinary member (not a workspace admin) without the hidden space: unauthorized reads as missing.
      expect((await tool('read_attachment_text', { fileId: 'hidden-file' }, { user: 'bob' })).data.error).toBe('not_found');
      expect((await tool('attach_file', { parentType: 'record', parentId: 'hidden-rec', name: 'x.txt', contentBase64: b64('x') }, { user: 'bob' })).data.error).toBe('record not found');
      // Control: once bob joins the space the same read returns the text, so the refusal was the permission decision.
      await fixture.db.prepare("INSERT INTO space_members(space_id,user_id,role) VALUES('space-hidden','bob','viewer')").run();
      expect((await tool('read_attachment_text', { fileId: 'hidden-file' }, { user: 'bob' })).data.text).toBe('secret');
      // A viewer may read but not attach; the refused write leaves no staged bytes behind.
      expect((await tool('attach_file', { parentType: 'record', parentId: 'hidden-rec', name: 'x.txt', contentBase64: b64('x') }, { user: 'bob' })).data.error).toMatch(/read_only/);
      // The new write tools obey the same edit rights: a viewer can neither move nor draft automations there.
      expect((await tool('move_item', { type: 'block', id: 'hidden-blk-2', beforeId: 'hidden-blk-1' }, { user: 'bob' })).data.error).toMatch(/read_only/);
      expect((await fixture.db.prepare("SELECT json_extract(data,'$.order') o FROM records WHERE id='hidden-blk-2'").first<{ o: string }>())?.o).toBe('a1');
      expect((await tool('move_item', { type: 'page', id: 'hidden-page', parentId: null, beforeId: 'notes' }, { user: 'bob' })).data.error).toMatch(/read_only/);
      expect((await tool('save_automation_draft', { databaseId: 'hidden-db', name: 'x', trigger: { kind: 'record.created' }, actions: [{ type: 'set_field', fieldKey: 'priority', value: 'high' }] }, { user: 'bob' })).data.error).toMatch(/read_only/);
      expect((await fixture.db.prepare("SELECT COUNT(*) n FROM records WHERE collection='automations' AND json_extract(data,'$.databaseId')='hidden-db'").first<{ n: number }>())?.n).toBe(0);
      const orphans = await fixture.db.prepare("SELECT COUNT(*) n FROM files f WHERE f.uploaded_by='bob'").first<{ n: number }>();
      expect(orphans?.n).toBe(0);
      expect((await fixture.db.prepare("SELECT COUNT(*) n FROM file_chunks WHERE file_id NOT IN (SELECT id FROM files)").first<{ n: number }>())?.n).toBe(0);
    } finally {
      await fixture.db.prepare('UPDATE access_state SET enabled=0 WHERE id=1').run();
    }
  });

  it('creates 48 linked records with bodies inside one request budget and honours their stage', async () => {
    const made = await tool('create_database', {
      name: 'Load projects', kind: 'records', stages: [{ name: 'Idea' }, { name: 'Active' }], fields: [{ name: 'Objective', type: 'text' }],
    });
    ok(made);
    const projectsDb = String(made.data.id ?? made.data.databaseId);
    const tasksMade = await tool('create_database', {
      name: 'Load tasks', kind: 'tasks', stages: [{ name: 'To do' }, { name: 'Doing' }],
      fields: [{ name: 'Project', type: 'relation', target: projectsDb }],
    });
    ok(tasksMade);
    const tasksDb = String(tasksMade.data.id ?? tasksMade.data.databaseId);

    const projects = await tool('create_records', { databaseId: projectsDb, records: [{ title: 'Gathering', stage: 'Active' }, { title: 'Upkeep' }] });
    ok(projects);
    const gathering = projects.data.created[0].id as string;
    const stageOf = async (id: string) => JSON.parse((await fixture.db.prepare('SELECT data FROM records WHERE id=?').bind(id).first<string>('data'))!).status as string;
    const columns = JSON.parse((await fixture.db.prepare('SELECT data FROM records WHERE id=?').bind(projectsDb).first<string>('data'))!).columns as { id: string; name: string }[];
    expect(await stageOf(gathering)).toBe(columns.find((c) => c.name === 'Active')!.id);
    expect(await stageOf(projects.data.created[1].id)).toBe(columns[0].id);

    // A real connector adds authority checks, and the request spends calls before
    // the tool starts; a small direct save must fit in what is left.
    await fixture.db.prepare("INSERT INTO ai_connections(id,user_id,client_id,spaces_json,created_at,expires_at) VALUES('load-connector','alice','fixture','[\"space-core\"]',1,?)").bind(Date.now() + 1_000_000).run();
    const metered = withD1Budget(fixture.env as Env, 45), before = d1BudgetRemaining(metered.DB);
    ok(await tool('create_records', { databaseId: tasksDb, requestId: 'load-4-direct', records: Array.from({ length: 4 }, (_, i) => ({
      title: `Direct ${i}`, stage: 'Doing', relations: { Project: [projects.data.created[i % 2].id] }, body: 'One\n\nTwo',
    })) }, { env: { ...metered, CONNECTOR: { id: 'load-connector', version: 1 } } }));
    expect(before - d1BudgetRemaining(metered.DB)).toBeLessThanOrEqual(33);

    // By id, by title, a title shared with a task in the same call, and one unknown.
    const records = Array.from({ length: 48 }, (_, i) => ({
      title: i === 0 ? 'Upkeep' : `Load task ${i}`, stage: 'Doing',
      relations: { Project: [i % 2 ? gathering : 'Upkeep', ...(i === 3 ? ['No such project'] : [])] },
      ...(i === 5 ? { blockedBy: ['Load task 4'] } : {}),
      body: `Reason ${i}\n\n- [ ] One\n- [ ] Two\n- [ ] Three`,
    }));
    const input = { databaseId: tasksDb, records, requestId: 'load-48-linked' };
    // New cards save straight from the chat, inside one real connector request.
    await fixture.db.prepare("UPDATE access_state SET enabled=1 WHERE id=1").run();
    const loadEnv = withD1Budget(fixture.env as Env, 45), loadBefore = d1BudgetRemaining(loadEnv.DB);
    const done = await tool('create_records', input, { env: { ...loadEnv, CONNECTOR: { id: 'load-connector', version: 1 } } });
    await fixture.db.prepare("UPDATE access_state SET enabled=0 WHERE id=1").run();
    ok(done);
    expect(done.data.humanApprovalRequired).toBeUndefined();
    expect(done.data.created).toHaveLength(48);
    const spent = loadBefore - d1BudgetRemaining(loadEnv.DB);
    expect(spent, `spent ${spent}`).toBeLessThanOrEqual(35);
    const links = (await fixture.db.prepare("SELECT json_extract(data,'$.kind') kind, json_extract(data,'$.toId') toId FROM records WHERE collection='links' AND (json_extract(data,'$.toId') IN (?,?) OR json_extract(data,'$.kind')='blocks')")
      .bind(gathering, projects.data.created[1].id).all<{ kind: string; toId: string }>()).results;
    expect(links.filter((l) => l.toId === gathering)).toHaveLength(26);
    expect(links.filter((l) => l.toId === projects.data.created[1].id)).toHaveLength(26);
    expect(links.filter((l) => l.kind === 'blocks')).toHaveLength(1);
    await fixture.db.prepare("DELETE FROM ai_connections WHERE id='load-connector'").run();
  });
});
