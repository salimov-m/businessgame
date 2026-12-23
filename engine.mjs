// Owner-editable game rules. The browser never decides official balances.
import {catalog,assets,staff,wage,showroom} from './catalog.mjs';
export const defaults={startingCash:1000,depositRate:.0002,loanRate:.0008,taxRates:[.10,.12,.15]};
export const round=n=>Math.round(n*100)/100;
const qtyRound=n=>Math.round(n*1e6)/1e6;
const ledger=()=>({businessTax:0,companySpend:0,bankIn:0,bankOut:0,loanTaken:0,loanPaid:0,businessSale:0,businessLoss:0,luxuryBuy:0,luxurySell:0,purchases:0,tradeBuy:0,tradeSell:0,work:0,realized:0});
export const money=n=>'$'+Number(n).toLocaleString('en-US',{maximumFractionDigits:2});
export class GameError extends Error{}
const check=(ok,msg)=>{if(!ok)throw new GameError(msg)};
export function fresh(rules=defaults){
 const cash=rules.startingCash;
 return {cash,taxDue:0,taxPaid:0,taxByBusiness:{},company:{},marketHistory:{},bank:{deposit:0,debt:0},luxury:{},ledger:ledger(),report:null,positions:{},quotes:Object.fromEntries(assets.map(a=>[a.id,a.start])),previous:{},basis:{},day:1,levels:{},invested:0,history:[{day:1,value:cash}],logs:[{day:1,text:'You started with '+money(cash)}],speed:1,marketAt:Date.now()};
}
const levels=(s,b)=>s.levels[b.id]||0;
const proj=(s,b)=>s.company[b.id]?.levels||[0,0,0];
const price=(s,b)=>Math.round(b.cost*1.6**levels(s,b));
const profit=(s,b)=>{const [a,e,m]=proj(s,b);return Math.round(b.profit*levels(s,b)*(1+.12*a+.08*e+.10*m))};
const employees=(s,b,i)=>{const [a,e]=proj(s,b);return Math.round(levels(s,b)*staff[i]*(1+.08*a)/(1+.06*e))};
const wages=(s,b,i)=>employees(s,b,i)*wage[i];
const supplies=(s,b)=>Math.round(profit(s,b)*.6/(1+.08*proj(s,b)[1]));
const income=s=>catalog.reduce((v,b)=>v+profit(s,b),0);
const book=(s,b)=>Array.from({length:levels(s,b)},(_,i)=>Math.round(b.cost*1.6**i)).reduce((a,v)=>a+v,0)+(s.company[b.id]?.invested||0);
export const worth=s=>s.cash+s.invested+assets.reduce((v,a)=>v+(s.positions[a.id]||0)*s.quotes[a.id],0)+showroom.reduce((v,a)=>v+(s.luxury[a.id]?a.cost:0),0)+s.bank.deposit-s.bank.debt-s.taxDue;
function addLog(s,text){s.logs.unshift({day:s.day,text});s.logs=s.logs.slice(0,25)}
function record(s){const value=round(worth(s));if(s.history.at(-1)?.day===s.day)s.history.at(-1).value=value;else s.history.push({day:s.day,value});s.history=s.history.slice(-100)}
function history(s,a){if(!s.marketHistory[a.id]?.length){const p=s.quotes[a.id];s.marketHistory[a.id]=Array.from({length:36},(_,i)=>p*(1+Math.sin(i*.34)*a.vol*.35+Math.sin(i*.91)*a.vol*.12)).concat(p)}return s.marketHistory[a.id]}
function tick(s,scale){for(const a of assets){const h=history(s,a),p=s.quotes[a.id],c=Math.max(.000001,qtyRound(p*(1+(Math.random()*2-1)*a.vol*scale)));s.previous[a.id]=p;s.quotes[a.id]=c;h.push(c);s.marketHistory[a.id]=h.slice(-90)}}
export function refreshMarket(s,now=Date.now()){const count=Math.min(90,Math.max(0,Math.floor((now-(s.marketAt||now))/1800)));if(count){for(let i=0;i<count;i++)tick(s,.055);s.marketAt=now;record(s)}return count>0}
const taxRate=(p,r)=>p>1e6?r.taxRates[2]:p>1e5?r.taxRates[1]:p>2e4?r.taxRates[0]:0;
const finiteAmount=n=>typeof n==='number'&&Number.isFinite(n)&&n>0&&n<=1e15;
export function apply(s,type,p={},rules=defaults){
 let msg='',details=null;
 const b=()=>{const item=catalog.find(x=>x.id===p.id);check(item,'Unknown business');return item};
 const a=()=>{const item=showroom.find(x=>x.id===p.id);check(item,'Unknown asset');return item};
 const afford=n=>check(Number.isFinite(n)&&n>=0&&s.cash>=n,'Not enough cash');
 const updateCash=n=>{s.cash=round(s.cash+n)};
 switch(type){
 case 'work':check(!s.ledger.work,'Only one shift per day');updateCash(25);s.ledger.work=25;msg='Worked a shift · +$25';break;
 case 'buyBusiness':{const x=b(),l=levels(s,x),cost=price(s,x);check(l<100,'Maximum upgrade level reached');check(l||catalog.filter(y=>levels(s,y)>0).length<15,'15-business limit reached');afford(cost);updateCash(-cost);s.invested+=cost;s.ledger.purchases+=cost;s.levels[x.id]=l+1;msg=(l?'Upgraded ':'Purchased ')+x.name+' · '+money(cost);break}
 case 'sellBusiness':{const x=b();check(levels(s,x)>0,'Business not owned');const cost=book(s,x),proceeds=round(cost*.65);updateCash(proceeds);s.invested=Math.max(0,s.invested-cost);s.ledger.businessSale+=proceeds;s.ledger.businessLoss+=cost-proceeds;delete s.levels[x.id];delete s.company[x.id];msg='Sold '+x.name+' · '+money(proceeds);break}
 case 'project':{const x=b(),i=p.index;check(x.projects&&levels(s,x)&&Number.isInteger(i)&&i>=0&&i<3,'Unknown or unowned corporate project');const l=proj(s,x)[i];check(l<10,'Project fully upgraded');const cost=Math.round(x.cost*[.03,.025,.02][i]*1.65**l);afford(cost);const c=s.company[x.id]||={levels:[0,0,0],invested:0};c.levels[i]++;c.invested+=cost;s.invested+=cost;updateCash(-cost);s.ledger.companySpend+=cost;msg=x.name+' · '+x.projects[i]+' upgraded';break}
 case 'trade':{const x=assets.find(x=>x.id===p.id),q=p.quantity;check(x&&['buy','sell'].includes(p.side),'Unknown market or order');const frac=x.group==='crypto'&&x.id!=='crypto';check(finiteAmount(q)&&q<=1e9&&(frac?Math.abs(q*1e6-Math.round(q*1e6))<1e-5:Number.isSafeInteger(q)),'Invalid quantity');const n=s.positions[x.id]||0,base=s.basis[x.id]||0,raw=q*s.quotes[x.id]*(p.side==='buy'?1.005:.995);
 // Integer cents: purchases round up and sales down to prevent tiny-order arbitrage.
 const cost=p.side==='buy'?Math.ceil(raw*100)/100:Math.floor(raw*100)/100;check(cost>=.01,'Minimum order value is $0.01');if(p.side==='buy'){afford(cost);check(n+q<=1e9,'Position limit reached');updateCash(-cost);s.ledger.tradeBuy+=cost;s.positions[x.id]=qtyRound(n+q);s.basis[x.id]=base+cost}else{check(q<=n,'Not enough units');updateCash(cost);s.ledger.tradeSell+=cost;s.ledger.realized+=cost-base*q/n;s.positions[x.id]=qtyRound(n-q);s.basis[x.id]=base*(n-q)/n}
 msg=(p.side==='buy'?'Bought ':'Sold ')+q+' '+x.name+' · '+money(cost);break}
 case 'bank':{let n=p.amount;check(finiteAmount(n),'Invalid amount');n=round(n);check(n>=.01,'Minimum amount is $0.01');const bank=s.bank;
 if(p.action==='deposit'){afford(n);updateCash(-n);bank.deposit=round(bank.deposit+n);s.ledger.bankIn+=n}
 else if(p.action==='withdraw'){check(bank.deposit>=n,'Not enough savings');bank.deposit=round(bank.deposit-n);updateCash(n);s.ledger.bankOut+=n}
 else if(p.action==='borrow'){check(n<=Math.max(0,Math.floor(Math.max(0,worth(s))*.30)-bank.debt)||n<=Math.max(0,500-bank.debt),'Credit limit exceeded');bank.debt=round(bank.debt+n);updateCash(n);s.ledger.loanTaken+=n}
 else if(p.action==='repay'){afford(n);check(bank.debt>=n,'Repayment exceeds loan debt');bank.debt=round(bank.debt-n);updateCash(-n);s.ledger.loanPaid+=n}
 else throw new GameError('Unknown bank action');msg='Bank '+p.action+' · '+money(n);break}
 case 'buyLuxury':{const x=a();check(!s.luxury[x.id],'Already owned');afford(x.cost);updateCash(-x.cost);s.luxury[x.id]=true;s.ledger.luxuryBuy+=x.cost;msg='Purchased '+x.name+' · '+money(x.cost);break}
 case 'sellLuxury':{const x=a();check(s.luxury[x.id],'Asset not owned');const val=round(x.cost*.8);delete s.luxury[x.id];updateCash(val);s.ledger.luxurySell+=val;msg='Sold '+x.name+' · '+money(val);break}
 case 'day':{const day=s.day,profits=income(s),pay=catalog.reduce((v,x,i)=>v+wages(s,x,i),0),goods=catalog.reduce((v,x)=>v+supplies(s,x),0),revenue=profits+pay+goods;const depositInterest=round(s.bank.deposit*rules.depositRate),loanInterest=round(s.bank.debt*rules.loanRate);s.bank.deposit=round(s.bank.deposit+depositInterest);s.bank.debt=round(s.bank.debt+loanInterest);updateCash(profits);
 let taxAccrued=0,taxPaid=0;for(const x of catalog){const p=profit(s,x),t=round(p*taxRate(p,rules));if(t){taxAccrued+=t;s.taxByBusiness[x.id]=round((s.taxByBusiness[x.id]||0)+t)}}s.taxDue=round(s.taxDue+taxAccrued);
 if(day%30===0){taxPaid=s.taxDue;updateCash(-taxPaid);s.taxPaid=round(s.taxPaid+taxPaid);s.taxDue=0;s.taxByBusiness={};}
 s.report={...s.ledger,day,profit:profits,wages:pay,supplies:goods,revenue,depositInterest,loanInterest,taxAccrued,taxPaid};details=s.report;s.ledger=ledger();s.day++;tick(s,1);msg='Day '+day+' completed · Profit '+money(profits)+(taxPaid?' · Tax paid '+money(taxPaid):'');break}
 case 'reset':check(p.confirmation==='RESET','Type RESET to confirm');s=fresh(rules);msg='Game restarted';break;
 default:throw new GameError('Unknown action');
 }
 check(Number.isFinite(worth(s))&&Math.abs(worth(s))<=1e15&&Math.abs(s.cash)<=1e15,'Game balance limit reached');
 addLog(s,msg);record(s);return {state:s,message:msg,details};
}
