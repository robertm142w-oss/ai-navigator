// The Word's owner-controlled hybrid pilot. Only the current question travels to the
// fixed ASRM endpoint, and only after an explicit Ask cloud action. No owner key,
// personal memory, files or conversation history is included.
(function(root){
  'use strict';
  const BASE='https://asrm-the-word.asrm-global-tech.workers.dev/api/v1/';
  const SESSION_KEY='the-word-cloud-session-v1';
  const TOKEN=/^[a-f0-9]{64}$/;
  const STATUS={
    401:'Cloud session is no longer valid. Use the web pilot or ask the owner for help.',
    403:'Cloud request was not authorized.',
    429:'The free cloud reasoning allowance has been reached. Local tools are still available.',
    503:'Cloud reasoning is temporarily unavailable.'
  };
  function create({request,storage}={}){
    if(typeof request!=='function')throw Error('Native cloud transport unavailable');
    let token='',active=false,sequence=0;
    try{const s=storage?.getItem(SESSION_KEY);if(TOKEN.test(s||''))token=s;}catch{}
    async function post(path,body,auth){
      const url=BASE+path;
      const headers={'Content-Type':'application/json'};
      if(auth)headers.Authorization='Bearer '+auth;
      let response;
      try{response=await request({url,method:'POST',headers,data:body,disableRedirects:true,connectTimeout:8000,readTimeout:20000,responseType:'json'});}
      catch{throw Error('Cloud connection unavailable. No local model was started.');}
      if(response?.url&&response.url!==url)throw Error('Unexpected cloud destination.');
      if(!Number.isInteger(response?.status)||response.status<200||response.status>=300)throw Error(STATUS[response?.status]||'Cloud request did not complete.');
      let data=response.data;
      if(typeof data==='string'){
        if(data.length>16000)throw Error('Cloud response was too large.');
        try{data=JSON.parse(data);}catch{throw Error('Cloud returned an invalid response.');}
      }
      if(!data||data.ok!==true)throw Error('Cloud returned an invalid response.');
      return data;
    }
    async function ask(question,consent){
      if(consent!==true)throw Error('Explicit permission to send this question is required.');
      const text=typeof question==='string'?question.trim():'';
      if(!text||text.length>1500)throw Error('Cloud questions must be between 1 and 1500 characters.');
      if(active)throw Error('Cloud request already working.');
      active=true;const id=++sequence;
      try{
        if(!token){
          const session=await post('session',{client:'native'});
          if(!TOKEN.test(session.token||''))throw Error('Cloud session unavailable.');
          token=session.token;
          // Session-only browser storage, not permanent app memory or logs.
          try{storage?.setItem(SESSION_KEY,token);}catch{}
        }
        if(id!==sequence)throw Error('Cloud response cancelled.');
        const result=await post('reason',{question:text,remoteConsent:true},token);
        if(id!==sequence)throw Error('Cloud response cancelled.');
        if(typeof result.answer!=='string'||!result.answer.trim()||result.answer.length>12000)throw Error('Cloud returned an invalid answer.');
        return result.answer;
      }finally{active=false;}
    }
    return Object.freeze({ask,cancel(){sequence++;},busy(){return active;}});
  }
  root.WordCloud=Object.freeze({create,base:BASE});
})(typeof window!=='undefined'?window:globalThis);
