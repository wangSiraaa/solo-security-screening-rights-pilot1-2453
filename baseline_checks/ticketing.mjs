import assert from 'node:assert/strict';
import { runNarrativeScenario } from '../src/ticketing-scenario.js';
import { runTwoTreatmentDemo } from '../src/ticketing.js';

// 补看凭条主线的窗口外回归：无记名替代凭条、真实核销、按号双轨、两段路径与两种日常处理。
const scenario = runNarrativeScenario();
assert.equal(scenario.ok, true);
assert.equal(scenario.outcomes.reconcile.ok, true);
assert.equal(scenario.outcomes.twoTreatments.distinctionVerified, true);
assert.equal(scenario.outcomes.earlyPartialPath.reClaimBlocked, 'SEGMENT_ALREADY_CONVERTED');
assert.deepEqual(scenario.outcomes.allocation.notified, ['T-B-HB-0003', 'T-B-HB-0005', 'T-B-HB-0007']);
assert.deepEqual(
  scenario.outcomes.allocation.latecomers.map((x) => x.requestNo),
  ['LC-20261212-01', 'LC-20261212-02'],
);

const demo = runTwoTreatmentDemo();
assert.equal(demo.distinction.verified, true);
assert.equal(demo.statusOnlyPath.isolation.seatsUntouched, true);
assert.equal(demo.seatsOnlyPath.isolation.statusUntouched, true);

console.log(
  'Stopped SCR-B-HB issues bearer BV vouchers with real HX redemption; early companion segment is not re-issued on resume; status-only vs seats-only daily entries produce two treatments.',
);
