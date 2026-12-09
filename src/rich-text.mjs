import {isDeepStrictEqual} from 'node:util';

// Text elements are edited without changing the surrounding block or untouched runs.
export const textTypes={2:'text',3:'heading1',4:'heading2',5:'heading3',6:'heading4',7:'heading5',8:'heading6',9:'heading7',10:'heading8',11:'heading9',12:'bullet',13:'ordered',14:'code',15:'quote',17:'todo'};
const textRun=e=>e&&Object.keys(e).length===1&&typeof e.text_run?.content==='string';
const style=e=>e.text_run.text_element_style??{};
const hasComments=x=>!!x?.comment_ids?.length;
export function blockElements(block){return block?.[textTypes[block?.block_type]]?.elements;}
export function plainText(elements){return elements.map(e=>textRun(e)?e.text_run.content:'').join('');}
export function protectedReason(block,elements){
 if(!Array.isArray(elements)||!elements.length||!elements.every(textRun))return 'Non-text elements (mentions, equations or unsupported elements) are protected.';
 if(hasComments(block)||hasComments(block?.[textTypes[block.block_type]])||hasComments(block?.[textTypes[block.block_type]]?.style)||elements.some(e=>hasComments(style(e))||hasComments(e.text_run)))return 'Commented text is protected.';
 if(elements.length>2000||plainText(elements).length>100000)return 'Block exceeds rich-text editing limits.';
 return null;
}
function validUnicode(s){return typeof s==='string'&&s.isWellFormed();}
function boundary(s,i){return i===0||i===s.length||!(s.charCodeAt(i)>=0xdc00&&s.charCodeAt(i)<=0xdfff&&s.charCodeAt(i-1)>=0xd800&&s.charCodeAt(i-1)<=0xdbff);}
export function replaceRange(elements,start,end,replacement,stylePolicy='reject'){
 const original=plainText(elements);
 if(!validUnicode(original)||!validUnicode(replacement)||!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>original.length||!boundary(original,start)||!boundary(original,end))throw Error('Invalid Unicode text or replacement range.');
 if(!['reject','first'].includes(stylePolicy))throw Error('Invalid style policy.');
 if(original.slice(start,end)===replacement)return structuredClone(elements);
 let offset=0;const spans=elements.map(e=>{const a=offset;offset+=e.text_run.content.length;return {e,a,b:offset};});
 const touched=spans.filter(s=>s.b>start&&s.a<end);
 // Insertions inherit the adjacent left run, or the first non-empty right run.
 const anchor=touched[0]??spans.find(s=>s.a<start&&s.b>=start)??spans.find(s=>s.b>start)??spans[0];
 if(!anchor)throw Error('Empty block cannot be edited.');
 if(touched.some(s=>!isDeepStrictEqual(style(s.e).link,style(anchor.e).link)))throw Error('Replacement crosses different hyperlink boundaries.');
 if(stylePolicy==='reject'&&touched.some(s=>!isDeepStrictEqual(style(s.e),style(anchor.e))))throw Error('Replacement crosses different text styles; use style_policy=first only if intended.');
 const clone=(e,content)=>({...structuredClone(e),text_run:{...structuredClone(e.text_run),content}});
 const before=[],after=[];
 for(const {e,a,b} of spans){
  if(b<=start)before.push(structuredClone(e));
  else if(a<start)before.push(clone(e,e.text_run.content.slice(0,start-a)));
  if(a>=end&&b>start)after.push(structuredClone(e));
  else if(b>end)after.push(clone(e,e.text_run.content.slice(end-a)));
 }
 const result=[...before,...(replacement?[clone(anchor.e,replacement)]:[]),...after];
 // Preserve the historical single-run response and coalesce identical adjacent runs.
 const merged=[];
 for(const e of result){
  const prev=merged.at(-1);
  const meta=x=>{const {content,...rest}=x.text_run;return rest;};
  if(prev&&isDeepStrictEqual(meta(prev),meta(e)))prev.text_run.content+=e.text_run.content;
  else merged.push(e);
 }
 if(!merged.length||!plainText(merged).length)throw Error('Removing all text from a block is not supported.');
 if(merged.length>2000||plainText(merged).length>100000)throw Error('Replacement exceeds rich-text editing limits.');
 if(plainText(merged)!==original.slice(0,start)+replacement+original.slice(end))throw Error('Text integrity check failed.');
 return merged;
}
export function replaceWhole(elements,oldText,newText,stylePolicy='reject'){
 if(!validUnicode(oldText)||!validUnicode(newText))throw Error('Invalid Unicode text.');
 if(plainText(elements)!==oldText)throw Error('Block text changed; read the latest block before editing.');
 if(oldText===newText)return structuredClone(elements);
 // Compare Unicode code points, then translate the unchanged edges back to UTF-16 offsets.
 const a=[...oldText],b=[...newText];let prefix=0,suffix=0;
 while(prefix<a.length&&prefix<b.length&&a[prefix]===b[prefix])prefix++;
 while(suffix<a.length-prefix&&suffix<b.length-prefix&&a[a.length-1-suffix]===b[b.length-1-suffix])suffix++;
 const start=a.slice(0,prefix).join('').length,end=oldText.length-a.slice(a.length-suffix).join('').length;
 return replaceRange(elements,start,end,b.slice(prefix,b.length-suffix).join(''),stylePolicy);
}
export function findRanges(text,needle,limit=101){
 if(!validUnicode(needle)||!needle.length)throw Error('Find text must be non-empty valid Unicode.');
 const ranges=[];let offset=0;
 while(ranges.length<limit){const start=text.indexOf(needle,offset);if(start<0)break;ranges.push([start,start+needle.length]);offset=start+needle.length;}
 return ranges;
}
