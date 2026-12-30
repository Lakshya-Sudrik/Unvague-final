const localized=require('./locales');
// The order also breaks ties between questions of equal priority.
const fields = [
  ['objective',20,'High','Who is this for and what should it accomplish?', /\b(?:for (?:my |our |the |a |an )?[a-z][a-z -]{2,35}|to (?:sell|reach|promote|showcase|book|attract|manage|track) [a-z ]+)/i],
  ['scope',25,'High','Which pages, features or assets must be delivered?', /\b(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)[ -]pages?|home\s?page|contact form|product catalog(?:ue)?|checkout|payment gateway|shopping cart|login|booking system|dashboard|search bar|user profiles?|push notifications?|admin panel|logo|brand guidelines|wireframes?)\b/gi],
  ['deadline',15,'High','What is the exact delivery date or time frame?', /\b(?:\d{4}-\d{2}-\d{2}|\d+[/-]\d+[/-]\d{2,4}|(?:in |within )?\d+ (?:days?|weeks?|months?)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}(?:,? \d{4})?|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?: \d{4})?)\b/gi],
  ['budget',15,'High','What is your budget and currency?', /(?:(?:₹|\$|€|£|\bINR|\bUSD|\bRs\.?)\s*\d[\d,]*(?:\.\d+)?[kK]?|\b\d[\d,]*(?:\.\d+)?[kK]?\s*(?:rupees|INR|USD|dollars)\b)/gi],
  ['style',10,'Medium','Which design style or example should we follow?', /\b(?:minimalist|corporate|playful|monochrome|dark mode|black and white|creative|retro|pastel)\b/gi],
  ['technical',10,'Medium','Which platforms or technical constraints apply?', /\b(?:responsive|mobile[ -]friendly|iOS|Android|React(?:\.js)?|Node\.js|Shopify|WordPress|Flutter|Figma|SVG|PNG|PDF)\b/gi],
  ['content',5,'Medium','Who will supply the text, images or other assets?', /\b(?:i|we|client|you|freelancer|designer)(?: will|'ll| must| can)? (?:provide|supply|write|create) (?:the |all )?(?:copy|content|images|photos|text|assets)\b/gi]
];
const vague = {deadline:/\b(?:asap|soon|urgent(?:ly)?|quickly|next week)\b/gi,
  budget:/\b(?:cheap|affordable|reasonable|low budget|inexpensive)\b/gi,
  style:/\b(?:modern|simple|premium|attractive|professional|beautiful|clean)\b/gi,
  technical:/\b(?:fast|secure|scalable|user-friendly)\b/gi};
const categories=fields.map(f=>f[0]);
const matches=(t,re)=>re?[...t.matchAll(new RegExp(re.source,'giu'))].map(m=>m[0]):[];
function extract(request,language='en'){
 let project_type=/\b(?:website|web site|webpage|landing page|web app)\b/i.test(request)?'website':
 /\b(?:app|application|android|ios)\b/i.test(request)?'app':/\b(?:logo|graphic design|poster|branding)\b/i.test(request)?'design':'general';
 let deliverable=request.match(/\b(?:website|web site|webpage|landing page|web app|mobile app|app|application|logo|poster|branding)\b/i)?.[0];
 if(!deliverable){
  for(const [type,pattern] of Object.entries(localized.deliverables)){
   const match=request.match(pattern);if(match){deliverable=match[0];project_type=type;break;}
  }
 }
 const requirements=fields.map(([category,,,,pattern])=>{
  let hits=[...new Set(matches(request,pattern).concat(matches(request,localized.patterns[category]))) ];
  if(category==='objective') hits=hits.map(h=>h.split(/\s+(?:asap|within|by|with|and|in|under|using|before)\b/i)[0].trim()).filter(h=>!/^for (?:INR|USD|Rs|a|an|the|my|our)$/i.test(h));
  const flags=[...new Set(matches(request,vague[category]).concat(matches(request,localized.vague[category])))];
  const conflict=['budget','deadline'].includes(category)&&hits.length>1;
  const uncertain=hits.some(h=>/(?:नहीं|नको|नसावे|નહીં|નથી|વગર)/u.test(request.slice(Math.max(0,request.indexOf(h)-20),request.indexOf(h)+h.length+15))||/\b(?:no|not|without|exclude|maybe|optional|possibly|except|don't|avoid)\b/i.test(request.slice(0,request.indexOf(h)).split(/[.!?;\n]/).pop()));
  const quotes=hits.length?hits:flags;
  const incomplete=category==='objective'&&hits.some(t=>/^for (?:my |our |the |a )?(?:business|company|brand|startup)$/i.test(t));
  return {category,status:!quotes.length?'Missing':!hits.length||uncertain||conflict||incomplete?'Unclear':'Confirmed',
   text:quotes.join(', ')||category,source_quote:quotes[0]??null,evidence:quotes,source_type:quotes.length?'original':null,
   vague_terms:flags,conflict,checked:false};
 });
 return {original_request:request,project_type,deliverable:deliverable||null,requirements,language,mode:'rules',suggestions:[]};
}
function summarize(brief){
 let score=0;
 const questions=[];
 for(const [index,[cat,weight,priority,englishQuestion]] of fields.entries()){
  const question=localized.questions[brief.language]?.[index]||englishQuestion;
  const r=brief.requirements.find(i=>i.category===cat);
  score+=weight*({Confirmed:1,Unclear:.5,Missing:0}[r.status]);
  if(r.status!=='Confirmed')questions.push({category:cat,priority,question:r.conflict?(localized.conflicts[brief.language]||'Several values appear. ')+question:question});
 }
 const scope=brief.requirements.find(r=>r.category==='scope');
 return {...brief,questions,readiness_score:score,needs_clarification:questions.some(q=>q.priority==='High'),
  checklist:scope.status==='Confirmed'?scope.evidence.map(text=>({text,checked:scope.completed?.includes(text)??false})):[]};
}
module.exports={extract,summarize,categories};
