const {rank}=require('../src/matching');
const test=require('node:test');
const assert=require('node:assert/strict');
const profiles=[{id:'a',available:true,skills:['React'],styles:['minimalist'],min:2000,max:10000,currency:'INR'},
 {id:'b',available:false,skills:['Vue'],styles:[],min:1000,max:3000,currency:'INR'}];
test('matching normalizes unknown criteria and explains results',()=>{
 const r=rank({skills:['react'],profiles});
 assert.equal(r[0].score,100);assert.equal(r[1].score,0);
 assert.equal(r[0].factors.length,2);
});
test('budget and currency constraints',()=>{
 assert.equal(rank({budget:5000,currency:'INR',profiles}).length,1);
 assert.equal(rank({budget:5000,currency:'USD',profiles}).length,0);
 assert.throws(()=>rank({budget:-1,profiles}));
});

test('all matching factors expose a matches array for the frontend',()=>{
 const [result]=rank({skills:['React'],budget:5000,currency:'INR',profiles});
 assert.ok(result.factors.every(f=>Array.isArray(f.matches)));
});
