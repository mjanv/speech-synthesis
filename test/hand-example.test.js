// The two-section worked example of docs §0.5 / §6.5, reproduced digit for digit.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('doc §0.5: two-section tube, A=[1,3], closed glottis, ideal open lips', () => {
  const A = [1, 3], r = (A[0] - A[1]) / (A[0] + A[1]);
  assert.equal(r, -0.5);
  let R = [0, 0], L = [0, 0];
  const expected = [            // [R1, L1, R2, L2] after ticks 1…7
    [1, 0, 0, 0], [0, -0.5, 0.5, 0], [-0.5, 0, 0, -0.5], [0, -0.5, -0.5, 0],
    [-0.5, 0, 0, 0.5], [0, 1, 0, 0], [1, 0, 0, 0],
  ];
  for (let n = 0; n < expected.length; n++) {
    const R2 = [(n === 0 ? 1 : 0) + 1 * L[0], 0], L2 = [0, 0];     // glottis: source + r_g·L, r_g = 1
    const w = r * (R[0] - L[1]);
    R2[1] = R[0] + w; L2[0] = L[1] + w;                              // junction (5.1)
    L2[1] = -R[1];                                                   // ideal open lips
    R = R2; L = L2;
    assert.deepEqual([R[0], L[0], R[1], L[1]].map((v) => v + 0), expected[n].map((v) => v + 0), `tick ${n + 1}`);
    const power = A[0] * (R[0] ** 2 + L[0] ** 2) + A[1] * (R[1] ** 2 + L[1] ** 2);
    assert.ok(Math.abs(power - 1) < 1e-12, `power at tick ${n + 1}`);
  }
});

test('doc §5.2: junction conserves power for a wave from either side', () => {
  for (const [A1, A2] of [[1, 3], [0.2, 5], [4, 4], [3, 0.01]]) {
    const r = (A1 - A2) / (A1 + A2);
    for (const [a, b] of [[1, 0], [0, 1], [0.7, -0.3]]) {
      const d = a + r * (a - b), c = b + r * (a - b);
      // power balance: arriving = leaving
      assert.ok(Math.abs(A1 * a * a + A2 * b * b - (A1 * c * c + A2 * d * d)) < 1e-12);
    }
  }
});
