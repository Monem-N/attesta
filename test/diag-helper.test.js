import test from 'node:test';
import assert from 'node:assert/strict';
import {diagOutcome} from '../regions/diag-helper.js';

test('point E is never consulted unless C = NON', () => {
  // A=NON, C=OUI routes to D. With D unanswered the tree is incomplete even
  // when E happens to be set (e.g. restored from a draft).
  const partial = diagOutcome({diagReport:'NON',diagAfter2015:'OUI',diagDeferred:'OUI'});
  assert.equal(partial.t,'Répondez aux questions');
  assert.equal(partial.cls,'');
});

test('point D is never consulted unless B = OUI', () => {
  const staleYes=diagOutcome({diagReport:'OUI',diagTwoYears:'OUI',diagDeferred:'OUI'});
  assert.notEqual(staleYes.t,'Effectuer un diagnostic approfondi');
  const staleNo=diagOutcome({diagReport:'OUI',diagTwoYears:'NON'});
  assert.notEqual(staleNo.t,'Attendre');
});

test('C = NON with E answered still yields the definitive outcome', () => {
  const deferred = diagOutcome({diagReport:'NON',diagAfter2015:'NON',diagDeferred:'OUI'});
  assert.equal(deferred.t,'Effectuer un diagnostic approfondi');
  assert.equal(deferred.cls,'ok');
});

test('C = OUI with D = NON still yields the waiting outcome', () => {
  assert.equal(diagOutcome({diagReport:'NON',diagAfter2015:'OUI',diagTwoYears:'NON'}).t,'Attendre');
});

test('A = OUI, B = NON is in order regardless of other answers', () => {
  const ok = diagOutcome({diagReport:'OUI',diagModified:'NON',diagDeferred:'OUI'});
  assert.equal(ok.t,'Installation en ordre');
});
