// Converts verified OR-Tools result into the same bounded ASRM OpenUI contract.
// Only display data; never actionable model commands.
function resultToOpenUI(result){
 if(!result||!['optimal','feasible'].includes(result.status)||!Array.isArray(result.assignments))throw Error('No feasible assignment to visualize.');
 const title='PRISM '+result.status+' assignment · cost '+result.objective;
 const rows=result.assignments.slice(0,30).map(a=>[String(a.job),String(a.worker),String(a.slot),String(a.cost)]);
 let label=result.assignments.length>30?title+' (first 30 of '+result.assignments.length+')':title;
 const doc='root = ResultTable('+[label,['Job','Worker','Slot','Cost'],rows].map(x=>JSON.stringify(x)).join(', ')+')';
 if(doc.length>4096)throw Error('Result exceeds UI limit. Use JSON results or narrower input.');
 return doc;
}
module.exports={resultToOpenUI};
