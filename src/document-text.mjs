// Keep document payload keys distinct from MCP's reserved content envelope.
export function documentTextResult(documentId,data){
 if(typeof data?.content!=='string')throw Error('Unexpected document response: upstream did not return a text body.');
 const document_text=data.content;
 return {document_id:documentId,document_text,character_count:[...document_text].length,empty:document_text.length===0};
}
