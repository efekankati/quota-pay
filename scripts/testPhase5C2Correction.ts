import assert from 'node:assert/strict';
import { createCorrectionDraft as make, reconcileCorrectionDraft as check } from '../src/utils/scanLifecycle';
const base:any={restaurantName:'Synthetic',currency:'EUR',total:10,items:[{name:'Tea',quantity:1,unitPrice:10,totalPrice:10,isCoperto:false}]};
const failures:string[]=[];
for(const issue of ['incomplete_extraction','ambiguous_currency','ambiguous_discount','negative_adjustment','ambiguous_tax','line_total_mismatch']){
 const d=make({...base,currency:issue==='ambiguous_currency'?'':'EUR',reconciliation:{issues:[issue],printedTotal:10}});
 if(check(d).valid || !check(d).reconciliation.issues.includes(issue as any)) failures.push(issue);
}
const missing=make({...base,printedTotalPresent:false,total:0}); missing.useCalculatedTotal=true;
if(check(missing).result.printedTotalPresent) failures.push('calculated');
if(check(make({...base,billDiscounts:[{label:'Coupon',amount:-2}]})).valid) failures.push('discount');
for(const q of [0,-1,0.5,NaN]){
 const d=make(base);d.items[0].quantity=q;
 if(check(d).valid)failures.push(String(q));
}
console.log('unsafe cases', failures);
assert.deepEqual(failures,[]);
import { reviewCorrectionIssue as review, acceptCalculatedTotal } from '../src/utils/scanLifecycle';
for (const issue of ['incomplete_extraction','ambiguous_discount','ambiguous_tax','ambiguous_charge','ambiguous_quantity','duplicate_candidate','line_total_mismatch'] as const) {
 const d=make({...base,reconciliation:{issues:[issue],printedTotal:10}});
 d.restaurantName='Changed';
 assert.equal(check(d).valid,false);
 const resolved=review(d,issue);
 assert.equal(check(resolved).valid,true,issue);
 assert.equal(check(d).valid,false);
}
for (const issue of ['invalid_item','invalid_amount','negative_adjustment'] as const){
 const d=make({...base,reconciliation:{issues:[issue],printedTotal:10}});
 assert.equal(check(review(d,issue)).valid,false);
}
for(const quantity of [Infinity,10001,'',null,'1x'])assert.equal(check(make({...base,items:[{...base.items[0],quantity}]})).valid,false);
assert.ok(check(make({...base,items:[{...base.items[0],quantity:undefined}]})).valid);
for(const amount of [Infinity,NaN,10.01,0.001,-2])assert.equal(check(make({...base,billDiscounts:[{label:'Coupon',amount}]})).valid,false);
const absent=make({...base,currency:''});
assert.equal(check(absent).valid,false);
absent.currency='USD';
assert.ok(check(absent).valid);
const diff=make({...base,total:11});
assert.equal(check(acceptCalculatedTotal(diff)).valid,false);
diff.printedTotal=10;
assert.equal(check(diff).reconciliation.totalSource,'corrected');
const accepted=acceptCalculatedTotal(missing);
assert.equal(check(accepted).reconciliation.printedTotal,null);
assert.equal(check(accepted).reconciliation.totalSource,'accepted_calculation');
accepted.items[0].unitPrice=accepted.items[0].totalPrice=11;
assert.equal(check(accepted).valid,false);
for(const currency of ['EUR','TRY','USD','KWD','JPY']){
 const d=make({...base,currency});
 for(const value of [1,1.02,1.023]){
   d.items[0].unitPrice=d.items[0].totalPrice=d.printedTotal=value;
   assert.equal(check(d).valid,value===1||currency==='KWD'||(value===1.02&&currency!=='JPY'));
 }
}
console.log('PASS correction evidence, quantities, precision and totals');
import { ReceiptParser } from '../src/services/ocr/ReceiptParser';
import { market,dining } from './fixtures/ocr/owner';
for (const [fixture,total] of [[market,95.37],[dining,497]] as const) {
 const parsed=ReceiptParser.parse(fixture);
 const d=make({...parsed,restaurantName:parsed.merchantName} as any);
 for(const name of ['Original','Renamed']){
   d.restaurantName=name;
   const c=check(d);
   assert.ok(c.valid,JSON.stringify(c.reconciliation.issues));
   assert.equal(c.result.total,total);
   if(total===95.37){
     assert.deepEqual(c.result.items.filter(i=>i.name.includes('PATATINE')).map(i=>i.totalPrice),[1.65,1.65]);
     assert.ok(c.result.items.some(i=>i.originalPrice===8.9&&i.totalPrice===7.4));
     assert.equal(c.result.billDiscounts?.[0].sharing,'equal');
   } else assert.equal(c.result.vatAmount,45.18);
 }
}
for(const [value,unitPrice,total] of [[0.85,2.2,1.87],[1.2,2.4,2.88],[0.6,2.2,1.32],[10,41,410]]){
 const d=make({...base,total,items:[{...base.items[0],totalPrice:total,unitPrice:total,measurement:{unit:value===10?'L':'kg',value,unitPrice,precision:3}}]});
 assert.equal(check(d).valid,true);
 assert.equal(check(d).result.items[0].measurement?.value,value);
 for(const patch of [{value:0},{unit:'?'},{value:NaN},{unitPrice:0},{unitPrice:-1},{value:value+1}]){
   const bad={...d,items:[{...d.items[0],measurement:{...d.items[0].measurement!,...patch}}]};
   assert.equal(check(bad).valid,false);
 }
 d.items[0].quantity=2;
 assert.equal(check(d).valid,false);
}
const taxed=make({...base,taxPrinted:true,vatAmount:1,vatBreakdown:[{rate:10,taxAmount:0.6},{rate:4,taxAmount:0.4}]});
assert.ok(check(taxed).valid);
taxed.vatBreakdown![0].taxAmount=0.61;
assert.equal(check(taxed).valid,false);
taxed.vatBreakdown![0].taxAmount=0.6;
taxed.items[0].vatRate=20;
assert.equal(check(taxed).valid,false);
taxed.items[0].vatRate=undefined;
assert.ok(check(taxed).valid);
for(const taxPrinted of [true,false])assert.equal(check(make({...base,taxPrinted,vatAmount:0})).reconciliation.includedTaxMinor,taxPrinted?0:null);
const promo=make({...base,items:[{...base.items[0],originalPrice:11,discountAmount:1,promotionGroup:'p'}]});
assert.ok(check(promo).valid);
promo.items[0].name='Different product';
assert.equal(check(promo).valid,false);
let seed=52026;
for(let i=0;i<300;i++){
 seed=(Math.imul(seed,1664525)+1013904223)>>>0;
 const cents=100+seed%9000;
 const d=make({...base,total:(cents-25)/100,items:[{...base.items[0],unitPrice:cents/100,totalPrice:cents/100}],billDiscounts:[{label:'Coupon',amount:0.25}]});
 if(i%3===1)d.items[0].quantity=0;
 if(i%3===2)d.sourceIssues.push('ambiguous_tax');
 assert.equal(check(d).valid,i%3===0,'seed 52026 case '+i);
}
console.log('PASS owner drafts, measured purchases, tax bands, promotions and 300 seeded cases');
const unexplained=make({...base,reconciliation:{issues:['unexplained_difference'],printedTotal:10}});
assert.equal(check(unexplained).valid,false);
const free=make({...base,total:0,items:[{...base.items[0],unitPrice:0,totalPrice:0,originalPrice:10,discountAmount:10}]});
assert.ok(check(free).valid);
assert.equal(check(make({...base,items:[]})).valid,false);
assert.ok(check(make({...base,billDiscounts:[{label:'Coupon',amount:0}]})).valid);
assert.equal(check(make({...base,items:[{...base.items[0],name:'REFUND'}]})).valid,false);

// P2: Negative rounding and negative net fees are deterministically blocked everywhere
import { reconcile } from '../src/utils/receiptReconciliation';
const negRoundStandalone = reconcile(
  { items: [{ name: 'Tea', quantity: 1, unitPrice: 10, totalPrice: 10, isCoperto: false, rawLine: 'Tea' }], billDiscounts: [], discountTotal: 0, copertoTotal: 0 },
  'EUR',
  [],
  9.98,
  null,
  0,
  -0.02
);
assert.ok(negRoundStandalone.issues.includes('ambiguous_charge'));
const negRoundPaired = reconcile(
  { items: [{ name: 'Tea', quantity: 1, unitPrice: 10, totalPrice: 10, isCoperto: false, rawLine: 'Tea' }], billDiscounts: [], discountTotal: 0, copertoTotal: 0 },
  'EUR',
  [],
  10.98,
  null,
  1,
  -0.02
);
assert.ok(negRoundPaired.issues.includes('ambiguous_charge'));
for (const rounding of [-0.02, -0.5]) {
  const negDraft = make({ ...base, total: 10 + rounding, rounding });
  const checkedNeg = check(negDraft);
  assert.equal(checkedNeg.valid, false);
  assert.ok(checkedNeg.reconciliation.issues.includes('invalid_amount'));
  assert.ok(checkedNeg.reconciliation.issues.includes('ambiguous_charge'));
  assert.equal(check(review(negDraft, 'ambiguous_charge')).valid, false);
  const negPairedDraft = make({ ...base, total: 11 + rounding, additionalTax: 1, rounding });
  const checkedNegPaired = check(negPairedDraft);
  assert.equal(checkedNegPaired.valid, false);
  assert.ok(checkedNegPaired.reconciliation.issues.includes('invalid_amount'));
  assert.ok(checkedNegPaired.reconciliation.issues.includes('ambiguous_charge'));
}

// P2: Rescanning produces a clean draft without carrying over stale tax/discount/review state
const dirtyScan1 = make({
  ...base,
  total: 10,
  taxPrinted: true,
  vatAmount: 1,
  vatBreakdown: [{ rate: 10, taxAmount: 0.6 }, { rate: 4, taxAmount: 0.5 }],
  billDiscounts: [{ id: 'old_d', label: 'Old Promo', amount: 2 }],
  reconciliation: { issues: ['ambiguous_tax', 'ambiguous_discount', 'incomplete_extraction'], printedTotal: 10 },
});
assert.equal(check(dirtyScan1).valid, false);
const cleanScan2 = make({
  ...base,
  total: 10,
  taxPrinted: false,
  vatAmount: 0,
  reconciliation: { issues: [], printedTotal: 10 },
});
const rescanChecked = check(cleanScan2);
assert.equal(rescanChecked.valid, true);
assert.deepEqual(rescanChecked.warnings, []);
assert.equal(rescanChecked.result.taxPrinted, false);
assert.equal(rescanChecked.result.vatAmount, 0);
assert.equal(rescanChecked.result.vatBreakdown, undefined);
assert.equal(rescanChecked.result.discountTotal, 0);
assert.deepEqual(rescanChecked.result.billDiscounts, []);
assert.equal(rescanChecked.reconciliation.totalSource, 'printed');
console.log('PASS P2 negative rounding boundaries and draft rescan recovery');
