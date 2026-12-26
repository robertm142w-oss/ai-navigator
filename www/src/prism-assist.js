/* PRISM lightweight assistance bridge for The Word.
 * Pure local capabilities first; domain engines remain responsible for execution.
 * No model download, network request, telemetry, or automatic device action.
 */
(function(root){
  'use strict';

  const PALETTE = Object.freeze([
    {name:'Teal',hex:'#0F766E',tags:['cool','dark']},
    {name:'Cobalt blue',hex:'#2563EB',tags:['cool','bright']},
    {name:'Warm amber',hex:'#D97706',tags:['warm','bright']},
    {name:'Violet',hex:'#7C3AED',tags:['cool','bright']},
    {name:'Coral',hex:'#F97316',tags:['warm','bright']},
    {name:'Forest green',hex:'#166534',tags:['cool','dark']},
    {name:'Rose',hex:'#E11D48',tags:['warm','bright']},
    {name:'Slate',hex:'#475569',tags:['neutral','dark']},
    {name:'Sunflower',hex:'#EAB308',tags:['warm','bright']},
    {name:'Sky blue',hex:'#0EA5E9',tags:['cool','bright']},
    {name:'Terracotta',hex:'#C2410C',tags:['warm','dark']},
    {name:'Lavender',hex:'#A78BFA',tags:['cool','bright']},
    {name:'Crimson',hex:'#991B1B',tags:['warm','dark']},
    {name:'Mint',hex:'#34D399',tags:['cool','bright']},
    {name:'Charcoal',hex:'#1F2937',tags:['neutral','dark']},
    {name:'Sand',hex:'#D6B98C',tags:['neutral','warm']}
  ].map(color=>Object.freeze(color)));

  function normalize(value){
    return String(value || '').trim().toLowerCase()
      .replace(/[’‘]/g, "'").replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
  }

  function hash(value){
    let result = 2166136261;
    for(let i=0;i<value.length;i++){
      result ^= value.charCodeAt(i);
      result = Math.imul(result,16777619);
    }
    return result >>> 0;
  }

  function parseColorRequest(value){
    const text = normalize(value);
    const match = text.match(/^(?:please )?(?:pick|choose|select|suggest|recommend)(?: me)? (?:a )?(?:(random|different|another|warm|cool|bright|dark|neutral) )?color(?: (?:for|to suit) (.+))?$/)
      || text.match(/^(?:please )?(?:give me|name) (?:a )?(?:(random|different|another|warm|cool|bright|dark|neutral) )?color(?: (?:for|to suit) (.+))?$/)
      || text.match(/^(?:(random|different|another|warm|cool|bright|dark|neutral) )?color(?: (?:for|to suit) (.+))?$/);
    if(!match) return null;
    return {style:(match[1] || '').trim(),purpose:(match[2] || '').trim()};
  }

  function pickColor(value, purpose, style){
    const key = normalize(value) + '|' + normalize(purpose) + '|' + normalize(style);
    const choices = style && ['warm','cool','bright','dark','neutral'].includes(style)
      ? PALETTE.filter(color=>color.tags.includes(style))
      : PALETTE;
    const color = choices[hash(key) % choices.length];
    return Object.freeze({name:color.name,hex:color.hex,purpose:purpose || '',style:style || ''});
  }

  function parseToolRequest(value){
    const text = normalize(value);
    if(/^(?:(?:please )?(?:help me )?(?:i want to )?(?:make|create|build|start) (?:me )?(?:a )?(?:movie|video)(?: from (?:my )?(?:photos|pictures|clips))?)$/.test(text) ||
       /^(?:please )?(?:open|launch|go to|show me) (?:the )?movie maker$/.test(text)){
      return {tool:'movie maker',route:'tools/movie-maker.html'};
    }
    if(/^(?:please )?(?:open|launch|go to|show me) (?:the )?(?:openui|dynamic interface)$/.test(text)){
      return {tool:'openui',route:'tools/openui/index.html'};
    }
    return null;
  }

  function formatCalculation(result){
    if(!result || typeof result !== 'object') return 'PRISM returned no calculation result.';
    return result.success
      ? String(result.value) + (result.unit ? ' ' + result.unit : '')
      : String(result.code || 'PRISM_ERROR') + ': ' + String(result.message || 'Calculation could not be completed.');
  }

  async function assist(request, options){
    const deps = options || {};
    const input = typeof request === 'string' ? request : request && request.input;
    const caller = typeof request === 'object' && request && request.caller
      ? String(request.caller) : 'unspecified';
    const text = normalize(input);

    const colorIntent = parseColorRequest(text);
    if(colorIntent){
      const color = pickColor(text,colorIntent.purpose,colorIntent.style);
      const suffix = color.purpose ? ' for ' + color.purpose : '';
      return {
        handled:true,caller,capability:'color.pick',mode:'lightweight-local',result:color,
        reply:'I picked ' + color.name + ' (' + color.hex + ')' + suffix + '.'
      };
    }

    const toolIntent = parseToolRequest(text);
    if(toolIntent){
      return {handled:true,caller,capability:'tool.open',mode:'lightweight-local',result:toolIntent,
        reply:toolIntent.tool==='openui'?'Opening OpenUI.':'Opening Movie Maker.'};
    }

    const calculation = text.match(/^prism calculate\s+(.+)$/i);
    if(calculation){
      const plugins = deps.plugins || root.Capacitor?.Plugins || {};
      const safety = deps.safety || root.WordSafety;
      const calculator = plugins.PrismMath;
      if(typeof calculator?.calculate !== 'function' ||
          (safety && typeof safety.supports === 'function' && !safety.supports('prism calculate',plugins))){
        return {handled:true,caller,capability:'math.calculate',mode:'unavailable',
          reply:'PRISM calculator is not wired into this build yet.'};
      }
      try{
        const run = () => calculator.calculate({expression:calculation[1]});
        const result = safety && typeof safety.call === 'function'
          ? await safety.call('PRISM calculation',run,12000)
          : await run();
        return {handled:true,caller,capability:'math.calculate',mode:'prism-engine',result,reply:formatCalculation(result)};
      }catch(error){
        return {handled:true,caller,capability:'math.calculate',mode:'recovered-error',
          reply:'PRISM calculation could not complete: ' + String(error?.message || error)};
      }
    }

    return {handled:false,caller,capability:null};
  }

  const api = Object.freeze({
    version:'0.2.0',
    capabilities:Object.freeze(['color.pick','math.calculate','tool.open']),
    reminderConflicts(rows,due,days){
      const minute=t=>Math.floor(t/60000);
      return rows.filter(r=>{
        if(r.done)return false;
        const gap=minute(due)-minute(r.due);
        if(!gap)return true;
        if(!days||!r.days){
          const period=gap>0?r.days:days;
          return period>0 && Math.abs(gap)%(period*1440)===0;
        }
        let a=days,b=r.days;
        while(b)[a,b]=[b,a%b];
        return gap%(a*1440)===0;
      });
    },
    assist,parseColorRequest,pickColor,parseToolRequest
  });
  root.PrismAssist = api;
  if(typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
