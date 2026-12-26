import React from 'react';
import { defineComponent, createLibrary, Renderer } from '@openuidev/react-lang';
import { z } from 'zod/v4';
const StatusCard=defineComponent({name:'StatusCard',description:'Display a status with progress.',props:z.object({title:z.string(),message:z.string(),progress:z.number()}),component:({props})=><section className="generated"><h2>{props.title}</h2><p>{props.message}</p><progress max="100" value={props.progress}/><strong>{props.progress}%</strong></section>});
const Checklist=defineComponent({name:'Checklist',description:'Display user-controlled local checkboxes.',props:z.object({title:z.string(),items:z.array(z.string())}),component:({props})=><section className="generated"><h2>{props.title}</h2>{(props.items||[]).map((item,i)=><label className="check" key={i}><input type="checkbox"/>{item}</label>)}</section>});
const library=createLibrary({components:[StatusCard,Checklist],root:'StatusCard'});
// Explicitly no toolProvider, action handlers, native bridge, query access or cloud sink.
export function OpenUIProvider({response,streaming,onError}){return <Renderer response={response} library={library} isStreaming={streaming} onError={onError}/>;}
export function makePrompt(){return library.prompt({preamble:'Generate a read-only ASRM status card or local checklist.',additionalRules:['Return precisely one root, using StatusCard(title,message,integer progress 0 to 100) or Checklist(title,array of strings). JSON-quoted arguments only. No tools, actions, queries or mutations.']});}
