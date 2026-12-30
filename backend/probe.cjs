const {local}=require('./src/store');
const {analyze}=require('./src/ai');
const {rank}=require('./src/matching');
(async()=>{
 const db=local(':memory:');
 try {
  const brief=await analyze('Build a five-page website with contact form, INR 25000 in 3 weeks.',{});
  await db.create('demo',{...brief,id:'test',version:1});
  console.log('Stored brief:',(await db.get('demo','test')).readiness_score);
  console.log('Other owner:',await db.get('other','test'));
  console.log('Match:',rank({skills:['React'],profiles:[{id:'demo',skills:['React'],styles:[],available:true}]}));
 } finally {db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
