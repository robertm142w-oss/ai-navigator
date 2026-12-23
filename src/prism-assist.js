/* PRISM lightweight assistance bridge for The Word.
 * Pure local capabilities first; domain engines remain responsible for execution.
 * No model download, network request, telemetry, or automatic device action.
 */
(function(root){
  'use strict';

  const PALETTE = Object.freeze([
    Object.freeze({name:'Teal',hex:'#0F766E'}),
    Object.freeze({name:'Cobalt blue',hex:'#2563EB'}),
    Object.freeze({name:'Warm amber',hex:'#D97706'}),
    Object.freeze({name:'Violet',hex:'#7C3AED'}),
    Object.freeze({name:'Coral',hex:'#F97316'}),
    Object.freeze({name:'Forest green',hex:'#166534'}),
    Object.freeze({name:'Rose',hex:'#E11D48'}),
    Object.freeze({name:'Slate',hex:'#475569'})
  ]);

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
    const match = text.match(/^(?:please )?(?:pick|choose|select|suggest|recommend)(?: me)? (?:a )?color(?: (?:for|to suit) (.+))?$/)
      || text.match(/^(?:please )?(?:give me|name) (?:a )?color(?: (?:for|to suit) (.+))?$/);
    if(!match) return null;
    return {purpose:(match[1] || '').trim()};
  }

  function pickColor(value, purpose){
    const key = normalize(value) + '|' + normalize(purpose);
    const color = PALETTE[hash(key) % PALETTE.length];
    return Object.freeze({name:color.name,hex:color.hex,purpose:purpose || ''});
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
      const color = pickColor(text,colorIntent.purpose);
      const suffix = color.purpose ? ' for ' + color.purpose : '';
      return {
        handled:true,
        caller,
        capability:'color.pick',
        mode:'lightweight-local',
        result:color,
        reply:'I picked ' + color.name + ' (' + color.hex + ')' + suffix + '.'
      };
    }

    const calculation = text.match(/^prism calculate\s+(.+)$/i);
    if(calculation){
      const plugins = deps.plugins || root.Capacitor?.Plugins || {};
      const safety = deps.safety || root.WordSafety;
      const calculator = plugins.PrismMath;
      if(typeof calculator?.calculate !== 'function' ||
          (safety && typeof safety.supports === 'function' && !safety.supports('prism calculate',plugins))){
        return {
          handled:true,caller,capability:'math.calculate',mode:'unavailable',
          reply:'PRISM calculator is not wired into this build yet.'
        };
      }
      try{
        const run = () => calculator.calculate({expression:calculation[1]});
        const result = safety && typeof safety.call === 'function'
          ? await safety.call('PRISM calculation',run,12000)
          : await run();
        return {
          handled:true,caller,capability:'math.calculate',mode:'prism-engine',
          result,reply:formatCalculation(result)
        };
      }catch(error){
        return {
          handled:true,caller,capability:'math.calculate',mode:'recovered-error',
          reply:'PRISM calculation could not complete: ' + String(error?.message || error)
        };
      }
    }

    return {handled:false,caller,capability:null};
  }

  const api = Object.freeze({
    version:'0.1.0',
    capabilities:Object.freeze(['color.pick','math.calculate']),
    assist,
    parseColorRequest,
    pickColor
  });
  root.PrismAssist = api;
  if(typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
