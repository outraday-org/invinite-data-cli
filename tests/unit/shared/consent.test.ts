import { describe, expect, it } from 'vitest';
import { loadManifest } from '../../../src/cli.js';
import { IN_PERSON, inPersonEffect, isApprovalDecision, operationAt } from '../../../src/shared/consent.js';

describe('what only a person at a terminal may run', () => {
  const operations = loadManifest().operations;

  it('covers every DELETE, secret rotation and test delivery of the manifest, and names no unknown operation', () => {
    const needed = operations.filter(({ method, path }) => method === 'delete' || /:(rotate-secret|test)$/.test(path)).map(({ operationId }) => operationId);
    expect(Object.keys(IN_PERSON).sort()).toEqual(needed.sort());
  });

  it('finds the operation of a raw path, however it is spelled; the more exact template wins', () => {
    const manifest = loadManifest();
    expect(operationAt(manifest, 'POST', '/v1/webhooks/whk_1:rotate-secret')?.operationId).toBe('rotateWebhookSecret');
    expect(operationAt(manifest, 'POST', '/v1/webhooks/whk_1%3Atest/')?.operationId).toBe('testWebhook');
    expect(operationAt(manifest, 'GET', '/v1/dividends/summary')?.operationId).toBe('getDividendSummary');
    expect(operationAt(manifest, 'POST', '/v1/screen')?.operationId).toBe('screenCompanies');
    expect(operationAt(manifest, 'GET', '/v1/nothing/here')).toBeUndefined();
    for (const { method, path, operationId } of operations) {
      expect(operationAt(manifest, method.toUpperCase(), path.replace(/\{[^}]+\}/g, 'x1'))?.path, operationId).toBe(path);
    }
  });

  it('a DELETE the manifest does not know still needs a person; reads and ordinary writes do not', () => {
    expect(inPersonEffect('DELETE', undefined)).toBeTruthy();
    expect(inPersonEffect('get', operations.find(({ operationId }) => operationId === 'getAlert'))).toBeUndefined();
    expect(inPersonEffect('post', operations.find(({ operationId }) => operationId === 'pauseAlert'))).toBeUndefined();
  });

  it('counts the deletes of a batch: it is the one delete without a DELETE', () => {
    const batch = operations.find(({ operationId }) => operationId === 'batchAlerts');
    expect(inPersonEffect('post', batch, { items: [{ op: 'pause', id: 'a' }, { op: 'delete', id: 'b' }, { op: 'delete', id: 'c' }] })).toBe('It deletes 2 alerts for good.');
    for (const body of [{ items: [{ op: 'pause', id: 'a' }, { type: 'halt' }] }, { items: 'x' }, undefined]) expect(inPersonEffect('post', batch, body)).toBeUndefined();
  });

  it('knows the decisions on a prepared change in every spelling', () => {
    for (const path of ['/v1/me/change-approvals/chg_1:approve', '/v1/me/change-approvals/chg_1%3Adecline', '//v1/me//change-approvals/chg_1:approve/', '/proxy/v1/me/change-approvals/chg_1:approve']) {
      expect(isApprovalDecision(path), path).toBe(true);
    }
    expect(isApprovalDecision('/v1/me/change-approvals/chg_1')).toBe(false);
  });
});
