import type { INestApplication } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';

const url = process.env.FINANCIAL_TEST_DATABASE_URL;
type User = { id: string; token: string };
type Scope = { companyId: string; branchId: string };

describe.skipIf(!url)('Fundação financeira HTTP e PostgreSQL', () => {
  let app: INestApplication | undefined;
  let base: string;
  let db: PrismaService['database'];
  let owner: User;
  let reader: User;
  let foreignOwner: User;
  let own: Scope;
  let otherBranch: Scope;
  let otherCompany: Scope;
  let debit: string;
  let credit: string;
  let bank: string;
  let foreignBank: string;
  let center: string;

  async function user() {
    const email = randomUUID() + '@example.test';
    const password = randomBytes(24).toString('base64url');
    const row = await db.user.create({ data: { email, passwordHash: await hashPassword(password) } });
    const auth = app!.get(AuthService);
    return { id: row.id, token: (await auth.login({ email, password })).accessToken };
  }

  async function membership(scope: Scope, actor: User, kind: 'OWNER' | 'CUSTOM', grants: string[] = []) {
    const role = await db.role.create({ data: { companyId: scope.companyId, kind, name: kind === 'CUSTOM' ? randomUUID() : kind } });
    const member = await db.membership.create({ data: { companyId: scope.companyId, userId: actor.id, name: kind } });
    await db.memberRole.create({ data: { companyId: scope.companyId, membershipId: member.id, roleId: role.id } });
    await db.memberBranch.create({ data: { companyId: scope.companyId, membershipId: member.id, branchId: scope.branchId } });
    await db.rolePermission.createMany({ data: grants.map((permissionKey) => ({ companyId: scope.companyId, roleId: role.id, permissionKey })) });
  }

  async function branch(companyId: string, code: string): Promise<Scope> {
    const row = await db.branch.create({ data: { companyId, code, name: code, address: 'Endereço de teste' } });
    return { companyId, branchId: row.id };
  }

  async function company(actor: User) {
    const row = await db.company.create({ data: {
      legalName: 'Empresa', tradeName: 'Empresa', document: randomUUID().replaceAll('-', '').toUpperCase(),
    } });
    const scope = await branch(row.id, 'MATRIZ');
    await membership(scope, actor, 'OWNER');
    return scope;
  }

  function route(scope: Scope, suffix: string, shared = false) {
    const prefix = 'companies/' + scope.companyId + (shared ? '' : '/branches/' + scope.branchId);
    return prefix + '/finance/' + suffix;
  }

  function request(actor: User, path: string, body?: object, key = randomUUID() as string) {
    return fetch(base + '/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + actor.token, 'content-type': 'application/json', 'Idempotency-Key': key },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async function succeeds(response: Promise<Response>) {
    const res = await response;
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(201);
    return body as { id: string };
  }

  function entry() {
    return {
      competenceDate: '2025-01-01', cashDate: '2025-01-02', description: 'Reconhecimento manual',
      lines: [
        { categoryId: debit, side: 'DEBIT', amount: '0.10', accountId: bank },
        { categoryId: debit, side: 'DEBIT', amount: '0.20', accountId: bank },
        { categoryId: credit, side: 'CREDIT', amount: '0.30', costCenterId: center },
      ],
    };
  }

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('AUTH_JWT_SECRET', randomBytes(32).toString('hex'));
    app = await createApplication(false);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    db = app.get(PrismaService).database;
    [owner, reader, foreignOwner] = await Promise.all([user(), user(), user()]);
    own = await company(owner);
    otherCompany = await company(foreignOwner);
    otherBranch = await branch(own.companyId, 'OUTRA');
    await membership(own, reader, 'CUSTOM', ['finance.journal.read', 'finance.accounts.read']);
    await succeeds(request(owner, route(own, 'cutover', true), { cutoverDate: '2025-01-01' }));
    const root = await succeeds(request(owner, route(own, 'categories', true),
      { code: '1', name: 'Ativo', nature: 'ASSET', postable: false }));
    debit = (await succeeds(request(owner, route(own, 'categories', true),
      { code: '1.1', name: 'Disponibilidades', nature: 'ASSET', postable: true, parentId: root.id }))).id;
    credit = (await succeeds(request(owner, route(own, 'categories', true),
      { code: '4', name: 'Receitas', nature: 'REVENUE', postable: true }))).id;
    center = (await succeeds(request(owner, route(own, 'cost-centers', true), { code: 'LOJA', name: 'Loja' }))).id;
    bank = (await succeeds(request(owner, route(own, 'accounts'), { code: 'BANCO', name: 'Banco', kind: 'BANK' }))).id;
    foreignBank = (await succeeds(request(owner, route(otherBranch, 'accounts'), { code: 'BANCO', name: 'Banco', kind: 'BANK' }))).id;
  }, 25_000);

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('revalida permissões e veda leitura ou dimensão de outra filial ou empresa', async () => {
    expect((await request(reader, route(own, 'journal'))).status).toBe(200);
    expect((await request(reader, route(own, 'journal'), entry())).status).toBe(403);
    expect((await request(reader, route(otherBranch, 'accounts'))).status).toBe(403);
    expect((await request(foreignOwner, route(own, 'journal'))).status).toBe(403);
    const payload = entry();
    payload.lines[0].accountId = foreignBank;
    expect((await request(owner, route(own, 'journal'), payload)).status).toBe(400);
    const foreign = await succeeds(request(foreignOwner, route(otherCompany, 'categories', true),
      { code: '9', name: 'Outra', nature: 'REVENUE', postable: true }));
    const crossCompany = entry();
    crossCompany.lines[2].categoryId = foreign.id;
    expect((await request(owner, route(own, 'journal'), crossCompany)).status).toBe(400);
  });

  it('valida hierarquia, corte, regime de caixa, entrada numérica e balanço', async () => {
    expect((await request(owner, route(own, 'cutover', true), { cutoverDate: '2025-01-02' })).status).toBe(409);
    expect((await request(owner, route(own, 'categories', true),
      { code: '4.1', name: 'Filha', nature: 'REVENUE', postable: true, parentId: credit })).status).toBe(409);
    const payload = entry();
    const { cashDate, ...withoutCash } = payload;
    expect(cashDate).toBeTruthy();
    expect((await request(owner, route(own, 'journal'), withoutCash)).status).toBe(400);
    expect((await request(owner, route(own, 'journal'), { ...payload, competenceDate: '2024-12-31' })).status).toBe(400);
    const unbalanced = { ...payload, lines: payload.lines.map((line, i) => i === 2 ? { ...line, amount: '0.31' } : line) };
    expect((await request(owner, route(own, 'journal'), unbalanced)).status).toBe(400);
    const numeric = { ...payload, lines: payload.lines.map((line) => ({ ...line, amount: 0.1 })) };
    expect((await request(owner, route(own, 'journal'), numeric)).status).toBe(400);
  });

  it('registra uma única partida concorrente, auditável e com precisão de centavos', async () => {
    const key = randomUUID();
    const path = route(own, 'journal');
    const [a, b] = await Promise.all([
      succeeds(request(owner, path, entry(), key)), succeeds(request(owner, path, entry(), key)),
    ]);
    expect(a.id).toBe(b.id);
    expect((await request(owner, path, { ...entry(), description: 'Outra intenção' }, key)).status).toBe(409);
    const journal = await db.financialJournal.findUniqueOrThrow({
      where: { companyId_branchId_id: { ...own, id: a.id } }, include: { lines: { orderBy: { number: 'asc' } } },
    });
    expect(journal.sealed).toBe(true);
    expect(journal.lines.map((line) => line.amount.toFixed(2))).toEqual(['0.10', '0.20', '0.30']);
    const audit = await request(owner, route(own, 'audit'));
    expect(audit.status).toBe(200);
    expect((await audit.json()).filter((row: { entityId: string }) => row.entityId === a.id)).toHaveLength(1);
  });

  it('estorna uma única vez sob concorrência e preserva o original', async () => {
    const original = await succeeds(request(owner, route(own, 'journal'), entry()));
    const path = route(own, 'journal/' + original.id + '/reverse');
    const reversal = { competenceDate: '2025-01-02', cashDate: '2025-01-02', description: 'Estorno' };
    const results = await Promise.all([request(owner, path, reversal), request(owner, path, reversal)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const rows = await db.financialJournal.findMany({
      where: { ...own, OR: [{ id: original.id }, { reversalOfId: original.id }] },
      include: { lines: { orderBy: { number: 'asc' } } },
    });
    expect(rows).toHaveLength(2);
    expect(rows.find(({ id }) => id === original.id)?.lines.map(({ side }) => side)).toEqual(['DEBIT', 'DEBIT', 'CREDIT']);
    expect(rows.find(({ reversalOfId }) => reversalOfId === original.id)?.lines.map(({ side }) => side)).toEqual(['CREDIT', 'CREDIT', 'DEBIT']);
  });

  it('continua o livro por data e UUID sem repetir registros', async () => {
    const path = route(own, 'journal');
    for (let i = 0; i < 3; i++) await succeeds(request(owner, path, entry()));
    const rows = await (await request(owner, path)).json();
    expect(rows.length).toBeGreaterThan(2);
    const next = await request(owner, path + '?cursor=' + rows[0].id);
    expect(next.status).toBe(200);
    expect(await next.json()).toEqual(rows.slice(1));
    const suffix = 'journal?cursor=' + rows[0].id;
    expect((await request(owner, route(otherBranch, suffix))).status).toBe(400);
    expect((await request(foreignOwner, route(otherCompany, suffix))).status).toBe(400);
    expect((await request(owner, path + '?page=2&cursor=' + rows[0].id)).status).toBe(400);
    expect((await request(owner, path + '?cursor=' + randomUUID())).status).toBe(400);
  });

  it('bloqueia mutações diretas e diário desbalanceado no PostgreSQL', async () => {
    const original = await succeeds(request(owner, route(own, 'journal'), entry()));
    const where = { companyId_branchId_id: { ...own, id: original.id } };
    await expect(db.financialJournal.update({ where, data: { description: 'Tentativa' } })).rejects.toThrow();
    await expect(db.financialLine.updateMany({ where: { ...own, journalId: original.id }, data: { amount: 1 } })).rejects.toThrow();
    await expect(db.financialLine.create({ data: {
      ...own, journalId: original.id, number: 4, categoryId: credit, amount: '1.00', side: 'CREDIT',
    } })).rejects.toThrow();
    const id = randomUUID();
    await expect(db.$transaction(async (tx) => {
      await tx.financialJournal.create({ data: { ...own, id, actorId: owner.id, competenceDate: new Date('2025-01-01'), description: 'Inconsistente' } });
      await tx.financialLine.createMany({ data: [
        { ...own, journalId: id, number: 1, categoryId: debit, amount: '1.00', side: 'DEBIT' },
        { ...own, journalId: id, number: 2, categoryId: credit, amount: '0.99', side: 'CREDIT' },
      ] });
      await tx.financialJournal.update({ where: { companyId_branchId_id: { ...own, id } }, data: { sealed: true } });
    })).rejects.toThrow();
    expect(await db.financialJournal.count({ where: { ...own, id } })).toBe(0);
  });

  it('liquida parcelas sob concorrência, estorna e mantém reconhecimento único', async () => {
    const customer = await db.customer.create({ data: {
      companyId: own.companyId, number: 1, person: 'INDIVIDUAL', name: 'Cliente teste',
      origin: 'FIXTURE', createdById: owner.id,
    } });
    const body = { kind: 'RECEIVABLE', counterpartyId: customer.id, reference: 'REC-001',
      description: 'Receita manual', competenceDate: '2025-01-01', controlCategoryId: debit, resultCategoryId: credit,
      installments: [{ dueDate: '2025-01-10', principal: '0.30' }, { dueDate: '2025-02-10', principal: '0.20' }] };
    const path = route(own, 'receivables');
    const createKey = randomUUID();
    const title = await succeeds(request(owner, path, body, createKey));
    expect((await succeeds(request(owner, path, body, createKey))).id).toBe(title.id);
    expect((await request(owner, path, body)).status).toBe(409);
    expect((await request(reader, path)).status).toBe(403);
    expect((await request(owner, route(otherBranch, 'receivables/' + title.id + '/settlements'), {
      installmentNumber: 1, accountId: foreignBank, bankCategoryId: debit, cashDate: '2025-01-02',
      reference: 'CROSS', principal: '0.20',
    })).status).toBe(404);
    const settle = (reference: string) => succeeds(request(owner, path + '/' + title.id + '/settlements', {
      installmentNumber: 1, accountId: bank, bankCategoryId: debit, cashDate: '2025-01-02', reference, principal: '0.20',
    }));
    const [a, b] = await Promise.all([settle('RECEIPT-A'), settle('RECEIPT-B')]);
    const settlePath = (id: string, action: string) => route(own, 'settlements/' + id + '/' + action);
    const results = await Promise.all([request(owner, settlePath(a.id, 'post'), { reason: 'Recebido' }),
      request(owner, settlePath(b.id, 'post'), { reason: 'Recebido' })]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const posted = results[0].status === 201 ? a : b;
    const pending = results[0].status === 201 ? b : a;
    const stored = await db.financialTitle.findUniqueOrThrow({ where: { companyId_branchId_id: { ...own, id: title.id } } });
    expect(stored.amount.toFixed(2)).toBe('0.50');
    expect((await request(owner, route(own, 'journal/' + stored.journalId + '/reverse'),
      { competenceDate: '2025-01-02', description: 'Direto' })).status).toBe(409);
    const projection = await request(owner, route(own, 'reports/summary?from=2025-01-01&through=2025-02-10'));
    expect(projection.status).toBe(200);
    expect((await projection.json()).cash.projectedReceivables).toBe('0.30');
    await succeeds(request(owner, settlePath(posted.id, 'reverse'), { date: '2025-01-03', reason: 'Compensação' }));
    await succeeds(request(owner, settlePath(pending.id, 'cancel'), { reason: 'Sem recebimento' }));
    await succeeds(request(owner, path + '/' + title.id + '/cancel', { date: '2025-01-03', reason: 'Cancelamento' }));
    const original = await db.financialJournal.findUniqueOrThrow({
      where: { companyId_branchId_id: { ...own, id: stored.journalId } }, include: { reversal: true },
    });
    expect(original.reversal?.reversalOfId).toBe(stored.journalId);
  });

  it('requer alçada e separa solicitante, aprovador e executor de pagamento', async () => {
    const supplier = await db.supplier.create({ data: { companyId: own.companyId, code: 'FOR-01',
      personType: 'INDIVIDUAL', legalName: 'Fornecedor teste', document: '52998224725', createdById: owner.id } });
    const liability = await succeeds(request(owner, route(own, 'categories', true), {
      code: '2', name: 'Obrigações', nature: 'LIABILITY', postable: true,
    }));
    const expense = await succeeds(request(owner, route(own, 'categories', true), {
      code: '5', name: 'Despesas', nature: 'EXPENSE', postable: true,
    }));
    const path = route(own, 'payables');
    const title = await succeeds(request(owner, path, { kind: 'PAYABLE', counterpartyId: supplier.id,
      reference: 'PAG-001', description: 'Despesa manual', competenceDate: '2025-01-01',
      controlCategoryId: liability.id, resultCategoryId: expense.id,
      installments: [{ dueDate: '2025-01-10', principal: '100.00' }],
    }));
    const settlement = await succeeds(request(owner, path + '/' + title.id + '/settlements', {
      installmentNumber: 1, accountId: bank, bankCategoryId: debit, cashDate: '2025-01-02', reference: 'PAG-A',
      principal: '100.00', interest: '0.02', penalty: '0.01', discount: '0.01', surchargeCategoryId: expense.id, discountCategoryId: credit,
    }));
    const approve = route(own, 'settlements/' + settlement.id + '/approve');
    const post = route(own, 'settlements/' + settlement.id + '/post');
    const decision = { reason: 'Conferido' };
    const approver = await user();
    await membership(own, approver, 'CUSTOM', ['finance.approvals.decide', 'finance.settlements.post']);
    const approverMembership = await db.membership.findUniqueOrThrow({ where: { companyId_userId: { companyId: own.companyId, userId: approver.id } } });
    expect((await request(owner, approve, decision)).status).toBe(403);
    expect((await request(approver, approve, decision)).status).toBe(403);
    await succeeds(request(owner, route(own, 'approval-limits/' + approverMembership.id), { maximum: '100.02' }));
    await succeeds(request(approver, approve, decision));
    expect((await request(approver, post, decision)).status).toBe(403);
    await succeeds(request(owner, post, decision));
    const row = await db.financialSettlement.findUniqueOrThrow({
      where: { companyId_branchId_id: { ...own, id: settlement.id } }, include: { journal: { include: { lines: true } } },
    });
    expect(row.journal?.lines.find(({ accountId }) => accountId === bank)?.amount.toFixed(2)).toBe('100.02');
  });

  it('mantém transferências em trânsito fora do fluxo externo e permite compensação', async () => {
    const transit = await succeeds(request(owner, route(own, 'accounts'), { code: 'TRANSITO', name: 'Em trânsito', kind: 'IN_TRANSIT' }));
    const destination = await succeeds(request(owner, route(own, 'accounts'), { code: 'BANCO2', name: 'Destino', kind: 'BANK' }));
    const source = await succeeds(request(owner, route(own, 'accounts'), { code: 'BANCO3', name: 'Origem', kind: 'BANK' }));
    const seed = entry();
    seed.lines[0].accountId = source.id;
    seed.lines[1].accountId = source.id;
    await succeeds(request(owner, route(own, 'journal'), seed));
    const body = { sourceAccountId: source.id, transitAccountId: transit.id, destinationAccountId: destination.id,
      categoryId: debit, amount: '0.30', date: '2025-01-02', reason: 'Transferência', reference: 'TRF-1' };
    const path = route(own, 'transfers');
    const before = await request(owner, route(own, 'reports/summary?from=2025-01-01&through=2025-01-02'));
    expect(before.status).toBe(200);
    const cashBefore = (await before.json()).cash.realizedNet;
    const transfer = await succeeds(request(owner, path, body));
    expect((await request(owner, path, { ...body, reference: 'TRF-2' })).status).toBe(409);
    const pending = await db.financialTransfer.findUniqueOrThrow({ where: { companyId_branchId_id: { ...own, id: transfer.id } } });
    expect(pending.state).toBe('IN_TRANSIT');
    expect((await request(owner, route(own, 'journal/' + pending.dispatchJournalId + '/reverse'),
      { cashDate: '2025-01-02', competenceDate: '2025-01-02', description: 'Estorno direto' })).status).toBe(409);
    await succeeds(request(owner, path + '/' + transfer.id + '/confirm', { date: '2025-01-03', reason: 'Confirmado' }));
    const during = await request(owner, route(own, 'reports/summary?from=2025-01-01&through=2025-01-02'));
    expect((await during.json()).cash.realizedNet).toBe(cashBefore);
    await succeeds(request(owner, path + '/' + transfer.id + '/reverse', { date: '2025-01-04', reason: 'Compensado' }));
    const reversed = await db.financialTransfer.findUniqueOrThrow({ where: { companyId_branchId_id: { ...own, id: transfer.id } } });
    expect(reversed.state).toBe('REVERSED');
  });

  it('concilia evidência agregada e parcial e preserva a reversão', async () => {
    const journal = await succeeds(request(owner, route(own, 'journal'), entry()));
    const base = route(own, 'bank-evidence');
    const details = { accountId: bank, date: '2025-01-02', side: 'DEBIT', amount: '0.30',
      reference: 'BANCO-001', description: 'Crédito verificado' };
    const evidence = await succeeds(request(owner, base, details));
    expect((await request(owner, base, details)).status).toBe(409);
    const path = base + '/' + evidence.id + '/matches';
    const a = await succeeds(request(owner, path, { journalId: journal.id, lineNumber: 1, amount: '0.10' }));
    expect((await request(owner, path, { journalId: journal.id, lineNumber: 1, amount: '0.01' })).status).toBe(409);
    await succeeds(request(owner, path, { journalId: journal.id, lineNumber: 2, amount: '0.20' }));
    const listEvidence = async () => (await (await request(owner, base)).json()) as { id: string; status: string; difference: string }[];
    expect((await listEvidence()).find(({ id }) => id === evidence.id)?.status).toBe('MATCHED');
    expect((await request(owner, route(own, 'journal/' + journal.id + '/reverse'),
      { cashDate: '2025-01-03', competenceDate: '2025-01-03', description: 'Estorno direto' })).status).toBe(409);
    await succeeds(request(owner, route(own, 'matches/' + a.id + '/reverse'), { reason: 'Evidência parcialmente substituída' }));
    expect((await listEvidence()).find(({ id }) => id === evidence.id)?.difference).toBe('0.10');
  });
});
