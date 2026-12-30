const {fail}=require('./store');
function tags(values){
 if(!Array.isArray(values)||values.length>40||values.some(x=>typeof x!=='string'||!x.trim()||x.length>80))fail(400,'Invalid skill or style tags');
 return [...new Set(values.map(x=>x.trim().toLowerCase()))];
}
const amount=n=>Number.isFinite(n)&&n>=0;
function rank(input,{allowAvailabilityOnly=false,maxProfiles=100}={}){
 const skills=tags(input.skills??[]),style=tags(input.styles??[]);
 const {budget,currency,profiles}=input;
 if(!allowAvailabilityOnly&&!skills.length&&!style.length&&budget==null)fail(400,'Specify at least one selection criterion');
 if(!Array.isArray(profiles)||profiles.length>maxProfiles)fail(400,'Invalid profile count');
 if(input.availableOnly!==undefined&&typeof input.availableOnly!=='boolean')fail(400,'Invalid availability filter');
 if(budget!=null&&(!amount(budget)||typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency)))fail(400,'Use a numeric budget and three-letter uppercase currency');
 const results=[];
 for(const p of profiles){
  if(!p||typeof p.id!=='string'||!p.id.trim()||p.id.length>100||typeof p.available!=='boolean')fail(400,'Each profile needs an ID and availability');
  if(input.availableOnly===true&&!p.available)continue;
  const skillsFound=tags(p.skills),stylesFound=tags(p.styles);
  const factors=[];
  function scoreTags(name,required,actual,weight){
   if(!required.length)return;
   const matches=required.filter(t=>actual.includes(t));
   factors.push({name,matches,weight,ratio:matches.length/required.length});
  }
  scoreTags('skills',skills,skillsFound,40);
  scoreTags('styles',style,stylesFound,20);
  if(budget!=null){
   if(!amount(p.min)||!amount(p.max)||p.min>p.max||currency!==p.currency||budget<p.min||budget>p.max)continue;
   factors.push({name:'budget',matches:[],weight:25,ratio:1});
  }
  factors.push({name:'availability',matches:[],weight:15,ratio:Number(p.available)});
  const total=factors.reduce((n,x)=>n+x.weight,0);
  results.push({id:p.id,score:Math.round(100*factors.reduce((n,x)=>n+x.weight*x.ratio,0)/total),factors});
 }
 return results.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
}
module.exports={rank};
