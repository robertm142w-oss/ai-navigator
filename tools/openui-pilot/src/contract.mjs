// ASRM-owned, provider-neutral component contract. No model-originated actions.
export const examples = {
 status: 'root = StatusCard("The Word", "Offline rendering ready", 100)',
 checklist: 'root = Checklist("A17 test checklist", ["Open The Word", "Check offline tools", "Verify memory and return"])',
 table: 'root = ResultTable("PRISM assignment", ["Job", "Worker", "Cost"], [["Door 1", "A", "2"], ["Door 2", "B", "3"]])'
};
export function validate(raw) {
 if(typeof raw !== 'string' || raw.length>4096) throw Error('Output must be at most 4096 characters.');
 const m=/^\s*root\s*=\s*(StatusCard|Checklist|ResultTable)\s*\(([\s\S]*)\)\s*$/.exec(raw);
 if(!m) throw Error('Only one StatusCard, Checklist or ResultTable root is allowed.');
 let a;try{a=JSON.parse('['+m[2]+']')}catch{throw Error('Use JSON-quoted arguments.')}
 const short=s=>typeof s==='string' && s.length>0 && s.length<=200;
 if(m[1]==='StatusCard' && a.length===3 && short(a[0])&&short(a[1])&&Number.isInteger(a[2])&&a[2]>=0&&a[2]<=100) return {type:m[1],args:a};
 if(m[1]==='Checklist' && a.length===2 && short(a[0])&&Array.isArray(a[1])&&a[1].length>0&&a[1].length<=12&&a[1].every(short)) return {type:m[1],args:a};
 if(m[1]==='ResultTable' && a.length===3 && short(a[0]) && Array.isArray(a[1]) && a[1].length>=1 && a[1].length<=6 && a[1].every(short) && Array.isArray(a[2]) && a[2].length<=30 && a[2].every(row=>Array.isArray(row)&&row.length===a[1].length&&row.every(short))) return {type:m[1],args:a};
 throw Error('Component arguments do not match the ASRM contract.');
}
export function toOpenUI(doc){return 'root = '+doc.type+'('+doc.args.map(x=>JSON.stringify(x)).join(', ')+')'}
