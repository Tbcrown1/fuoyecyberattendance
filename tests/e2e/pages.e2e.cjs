// Drives the real pages in a browser with Firebase replaced by small stubs.
// Needs Playwright: npm install --no-save playwright && npx playwright install chromium
const {chromium}=require('playwright'); const fs=require('fs'); const assert=require('assert'); const path=require('path');
const root=path.join(__dirname,'..','..','public');
const mocks={
'firebase-app':'export const initializeApp=()=>({});',
'firebase-app-check':'export const initializeAppCheck=()=>{};export class ReCaptchaEnterpriseProvider{}',
'firebase-firestore':`export const getFirestore=()=>({});export const doc=(d,c,i)=>({p:c+'/'+i});export const collection=(d,c)=>({c});export const query=c=>c;export const orderBy=()=>0;export const where=()=>0;
export const onSnapshot=(r,cb)=>{setTimeout(()=>cb(r.p?{exists:()=>true,data:()=>({active:true,sessionId:'s',courseCode:'CSC303',courseTitle:'Operating Systems',expiresAt:{toMillis:()=>Date.now()+200000}})}:{docs:[{id:'a',data:()=>({name:'TOLÚ ADÉ',matric:'CYB/0001',course:'CSC303',createdAt:{toMillis:()=>Date.now()-864e5}})},{id:'b',data:()=>({name:'BOLA',matric:'CYB/0002',course:'CSC303'})}]}),50);return()=>{}};`,
'firebase-auth':`const a={currentUser:null};export const getAuth=()=>a;export const onAuthStateChanged=(x,cb)=>{setTimeout(()=>cb(a.currentUser),20);return()=>{}};
const u=e=>({uid:'UidAbc',email:e,emailVerified:!e.startsWith('new'),getIdToken:async()=>{}});
export const signInWithEmailAndPassword=async(x,e)=>{a.currentUser=u(e);return{user:a.currentUser}};export const createUserWithEmailAndPassword=signInWithEmailAndPassword;
export const signOut=async()=>{a.currentUser=null};export const sendEmailVerification=async()=>{};export const sendPasswordResetEmail=async()=>{};`,
'firebase-functions':`export const getFunctions=()=>({});export const httpsCallable=(f,n)=>async d=>{if(n==='submitAttendance'){(window.__ids||=[]).push(d.requestId);if(window.__ids.length<3)throw Object.assign(new Error('net'),{code:'functions/unavailable'});return{data:{duplicate:true,message:'This submission was already received.'}}}return({data:n==='getAttendanceAdminSettings'?{location:{lat:7,lon:5,radiusMeters:20,label:'LT1'}}:{serverNow:Date.now()}})};`};
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:420,height:850}});const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.route('**/*',r=>{const u=new URL(r.request().url());
 if(u.host==='www.gstatic.com'){const k=u.pathname.split('/').pop().replace('.js','');return r.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:mocks[k]})}
 if(u.host!=='app.test')return r.abort();
 const f=u.pathname==='/'?'/index.html':u.pathname;if(!fs.existsSync(root+f))return r.abort();
 r.fulfill({contentType:f.endsWith('js')?'text/javascript':f.endsWith('css')?'text/css':'text/html',body:fs.readFileSync(root+f)})});
const vis=s=>p.isVisible(s);
await p.goto('https://app.test/');await p.waitForSelector('#loginBox',{state:'visible'});
for(const s of ['#attendanceView','#dashboard','#adminControls','#adminPassConfirm'])assert(!await vis(s),s);

for(const [id,t] of [['about','About'],['terms','Terms of Use'],['privacy','Privacy Policy'],['contact','Contact Us']]){await p.click('#'+id+'Link');await p.waitForTimeout(500);assert.equal(await p.textContent('#appDialogTitle'),t);await p.keyboard.press('Escape');await p.waitForTimeout(400);}
await p.click('#showForgotBtn');assert(!await vis('#adminPass'));await p.click('#showSignInBtn');
await p.fill('#adminEmail','new@x.com');await p.fill('#adminPass','password1');await p.click('#adminLoginBtn');await p.waitForTimeout(1800);assert(/Verify your email/.test(await p.textContent('#loginMsg')));assert(!await vis('#dashboard'));
await p.fill('#adminEmail','lec@x.com');await p.fill('#adminPass','password1');await p.click('#adminLoginBtn');await p.waitForSelector('#dashboard',{state:'visible'});await p.waitForTimeout(300);
assert(!await vis('#attendanceForm'));assert(!await vis('#legalLinks'));assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('footer')).position),'static');assert(!await vis('#loginBox'));assert((await p.textContent('#attendanceQrUrl')).endsWith('?l=UidAbc'));

const dlg=async()=>{await p.waitForSelector('#appDialog.show');return p.textContent('#appDialogTitle')};
await p.fill('#sessionCourse','CY303');await p.click('#deployTimerBtn');assert(/Course Code/.test(await dlg()));await p.click('#appDialogOk');await p.waitForTimeout(400);
await p.fill('#sessionCourse','cyb 303');await p.fill('#sessionTitle','Network Security');await p.click('#deployTimerBtn');assert.equal(await dlg(),'Start CYB303?');await p.waitForTimeout(500);await p.click('#appDialogOk');await p.waitForTimeout(500);assert.equal(await dlg(),'Attendance Started');await p.click('#appDialogOk');await p.waitForTimeout(800);
await p.click('#resetStudentBtn');assert.equal(await dlg(),'Reset a Student');assert(await p.isDisabled('#appDialogOk'));await p.fill('#appDialogInput','cyb/0001');await p.click('#appDialogOk');await p.waitForTimeout(500);assert.equal(await dlg(),'Nothing Saved');await p.click('#appDialogOk');await p.waitForTimeout(400);
await p.click('#deleteAllBtn');assert.equal(await dlg(),'Delete ALL Records?');await p.click('#appDialogCancel');await p.waitForTimeout(400);
await p.click('#logoutAdminBtn');assert.equal(await dlg(),'Sign Out?');await p.click('#appDialogOk');await p.waitForTimeout(1500);assert(await vis('#loginBox'));assert(!await vis('#attendanceView'));assert(!await vis('#dashboard'));
await p.goto('https://app.test/?l=UidAbc');await p.waitForTimeout(400);
for(const s of ['#loginBox','#dashboard','#adminControls','#adminSessionBtn','#viewDashboardBtn','#copyLinkBtn'])assert(!await vis(s),s);
assert.equal(await p.inputValue('#course'),'CSC303');assert.equal(await p.inputValue('#courseTitle'),'Operating Systems');assert(!await p.isEditable('#courseTitle'));assert(!await vis('#shareHeading'));assert(!await p.isEditable('#course'));assert(await p.isEditable('#name'));
await p.waitForSelector('#appDialog.show');assert.equal(await p.textContent('#appDialogTitle'),'Turn On Your Location');await p.click('#appDialogCancel');await p.waitForTimeout(400);
assert(await vis('#privacyLink'));for(const x of ['#aboutLink','#termsLink','#contactLink'])assert(!await vis(x),x);await p.click('#privacyLink');await p.waitForTimeout(500);assert.equal(await p.textContent('#appDialogTitle'),'Privacy Policy');await p.keyboard.press('Escape');await p.waitForTimeout(400);
await p.fill('#name','Ada');await p.fill('#matric','m1');await p.fill('#department','cs');await p.fill('#faculty','sci');await p.click('#btn');await p.click('#finalSubmitBtn');
await p.waitForSelector('#appDialog.show');assert.equal(await p.textContent('#appDialogTitle'),'Turn On Your Location');await p.click('#appDialogOk');await p.waitForTimeout(400);
await p.context().grantPermissions(['geolocation']);await p.context().setGeolocation({latitude:7,longitude:5});
await p.click('#finalSubmitBtn');await p.waitForSelector('#successPopup.show',{timeout:15000});assert.equal(await p.evaluate(()=>window.__ids.length),3);assert.equal(await p.evaluate(()=>new Set(window.__ids).size),1);

await p.goto('https://app.test/');await p.waitForSelector('#loginBox',{state:'visible'});await p.fill('#adminEmail','lec@x.com');await p.fill('#adminPass','password1');await p.click('#adminLoginBtn');await p.waitForSelector('#dashboard',{state:'visible'});await p.waitForTimeout(500);
const rows=()=>p.locator('#data tr').count();assert.equal(await rows(),2);
assert(/oldest record will be deleted/.test(await p.textContent('#nextDeletion')));await p.fill('#search','ade tolu');assert.equal(await rows(),1);await p.fill('#search','0002');assert.equal(await rows(),1);await p.fill('#search','zzz');assert.equal(await rows(),0);assert(/No name/.test(await p.textContent('#searchStatus')));await p.fill('#search','');assert.equal(await rows(),2);
assert.deepEqual(errs,[]);console.log('ALL UI CHECKS PASSED');await b.close()})().catch(e=>{console.log(e.message);process.exit(1)});
