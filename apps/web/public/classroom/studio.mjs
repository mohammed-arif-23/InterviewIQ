import {resume, extract, followup, assess} from './rubric.mjs';

const stage = document.querySelector('#stage');
const recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let session, mic, utterance;
function stopVoice(){
  if(mic){ const old=mic; mic=null; old.onresult=old.onend=old.onerror=old.onspeechend=null; old.abort(); }
  utterance=null;
  window.speechSynthesis?.cancel();
}
function reset(){
  stopVoice();
  session={project:null,role:'Junior software engineer',questions:[],answers:[[],[]],turn:0,retry:false,ended:null,latency:null};
  prepare();
}
function el(tag,text,parent=stage){
  const node=document.createElement(tag);
  if(text!==null) node.textContent=text;
  parent.append(node);
  return node;
}
function button(label,action,primary=false){
  const b=el('button',label); b.onclick=action; if(primary)b.className='primary'; return b;
}
function heading(step,kicker,title){
  stage.replaceChildren();
  document.querySelectorAll('#steps li').forEach((li,i)=>i===step?li.setAttribute('aria-current','step'):li.removeAttribute('aria-current'));
  el('small',kicker);el('h2',title);
}
function prepare(){
  heading(0,'01 / PREPARE','Meet your candidate');
  el('p','Use Mira’s fictional résumé to prepare a project interview.');
  if(!session.project){button('Load sample résumé',()=>{session.project=extract(resume);prepare()},true);return}
  const panel=el('div',null); panel.className='panel';
  el('h3',session.project.name,panel);el('p',session.project.summary,panel);el('strong',session.project.stack,panel);
  const raw=el('details',null,panel);el('summary','View fictional résumé',raw);el('pre',resume,raw);
  const label=el('label','Practice role'); const role=el('select',null,label);
  for(const name of ['Junior software engineer','Junior backend engineer']) el('option',name,role);
  button('Start interview',()=>{
    session.role=role.value;
    session.questions=[`For a ${session.role.toLowerCase()} role, walk me through ${session.project.name}. What did it do and what did you build?`];
    answerScreen();speak();
  },true);
}
function status(message){const node=document.querySelector('#status');if(node)node.textContent=message}
function speak(){
  const synth=window.speechSynthesis, voice=synth?.getVoices().find(v=>v.localService && /^en/i.test(v.lang));
  if(!voice){status('Local English voice unavailable. Read the question above or try Play question again.');return}
  stopVoice();
  const speech=new SpeechSynthesisUtterance(session.questions[session.turn]); utterance=speech; speech.voice=voice;
  speech.onstart=()=>{if(utterance===speech && session.turn===1 && !session.retry && session.ended!==null && session.latency===null)session.latency=performance.now()-session.ended};
  speech.onerror=()=>{if(utterance===speech)status('Playback interrupted. You can replay or read the question.')};
  synth.speak(speech);
}
window.speechSynthesis?.getVoices();
function answerScreen(){
  const t=session.turn, retry=session.retry;
  heading(retry?3:t+1,retry?'04 / ONE RETRY':`QUESTION 0${t+1} / 02`,session.questions[t]);
  button('Play question',speak);
  el('p','Dictation may send audio to your browser’s speech provider. You can also type. Review and correct the transcript before confirming.').className='hint';
  const label=el('label','Answer transcript');
  const input=el('textarea',null,label);input.rows=5;input.maxLength=6000;
  input.placeholder='Your answer…';input.value=retry?session.answers[t][0].text:'';
  const note=el('p','');note.id='status';note.setAttribute('role','status');
  let endTime=null;
  input.oninput=()=>{if(!mic)endTime=null};
  const record=button('Start dictation',()=>{
    if(mic){mic.stop();return}
    stopVoice(); const r=new recognition();mic=r;r.lang='en-US';r.interimResults=false;r.continuous=false;
    r.onspeechend=()=>{endTime=performance.now()};
    r.onresult=e=>{
      if(mic!==r)return;
      const chunk=Array.from(e.results).slice(e.resultIndex).map(x=>x[0].transcript).join(' ');
      input.value=(input.value+' '+chunk).trim().slice(0,6000);
      status('Check the transcript, especially project names and technical terms.');
    };
    r.onerror=e=>{status('Dictation could not finish ('+e.error+'). Type or try again.')};
    r.onend=()=>{if(mic===r){mic=null;record.textContent='Start dictation';confirm.disabled=false;play.disabled=false}};
    const play=stage.querySelector('button');
    try{r.start();record.textContent='Finish dictation';confirm.disabled=true;play.disabled=true;status('Listening…')}
    catch{mic=null;status('Microphone unavailable. You can type your answer.')}
  });record.disabled=!recognition;
  if(!recognition)status('Dictation unavailable in this browser. Type your answer below.');
  const confirm=button(retry?'Confirm retry & compare':'Confirm reviewed transcript',()=>{
    const text=input.value.trim();if(!text){status('Add an answer first.');input.focus();return}
    stopVoice();session.answers[t].push({text,rows:assess(text,t)});
    if(t===0 && !retry){
      session.ended=endTime;session.questions.push(followup(text,session.project.name));session.turn=1;answerScreen();speak();
    }else review();
  },true);
}
function review(){
  heading(3,'04 / PRACTICE FEEDBACK','Review your answers');
  el('p','Each point reflects a wording cue in this answer. Scores from 0–2 guide practice and do not assess hiring readiness.');
  for(const [i,attempts] of session.answers.entries()){
    el('small',`QUESTION 0${i+1}`);el('h3',session.questions[i]);
    const list=el('div',null);list.className='comparison';
    attempts.forEach(({text,rows},j)=>{
      const card=el('article',null,list);el('strong',j?'Retry':'Original',card);el('blockquote',text,card);
      rows.forEach(({label,score,step})=>{const line=el('div',null,card);line.className='rubric';el('strong',label+' · '+score+'/2',line);el('p',step,line)});
    });
    if(!session.retry)button('Retry answer '+(i+1),()=>{session.turn=i;session.retry=true;answerScreen()},true);
  }
  el('h3','Voice turnaround');
  el('p',session.latency===null?'Unavailable for this run. Measurement needs a speech-end event and audible follow-up playback.':(session.latency/1000).toFixed(2)+' s from the last detected speech end to follow-up playback starting, including transcript review.');
}
document.querySelector('#clear').onclick=reset;
window.addEventListener('pagehide',stopVoice);
reset();
