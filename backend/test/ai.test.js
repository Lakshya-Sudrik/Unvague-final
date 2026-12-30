const test=require('node:test');
const assert=require('node:assert/strict');
const {analyze}=require('../src/ai');

test('Gemini uses validated quotes and keeps suggestions for review',async()=>{
 const request='Build a website for our bookstore.';
 let sent;
 const brief=await analyze(request,{GEMINI_API_KEY:'test',GEMINI_MODEL:'test-model'},async(url,options)=>{
  sent={url,options};
  return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify({items:[
   {category:'scope',quote:'website',unclear:true},
   {category:'budget',quote:'INR 5000',unclear:false}
  ]})}]}}]})};
 });
 assert.ok(sent.url.includes('test-model:generateContent'));
 assert.equal(sent.options.headers['x-goog-api-key'],'test');
 assert.equal(brief.mode,'hybrid');
 assert.equal(brief.suggestions.length,1);
 assert.equal(brief.requirements.find(r=>r.category==='budget').status,'Missing');
});

test('Gemini failure falls back to local rules',async()=>{
 const brief=await analyze('Build a website',{GEMINI_API_KEY:'test',GEMINI_MODEL:'test-model'},async()=>{throw Error('offline')});
 assert.equal(brief.mode,'rules');
 assert.ok(brief.warning);
});
