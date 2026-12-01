import { Injectable } from '@nestjs/common';
import { Worker } from 'node:worker_threads';
import { IngestionError } from './ingestion-error';

export interface DocumentPage {
  page: number;
  text: string;
}
const parserCode = String.raw`
const {parentPort,workerData}=require('node:worker_threads');
(async()=>{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(workerData),isEvalSupported:false,disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,stopAtErrors:true,maxImageSize:0,verbosity:0});
 try{
  const doc=await task.promise;
  if(doc.numPages>100)throw Error('PDF_PAGE_LIMIT');
  const pages=[];let bytes=0;
  for(let page=1;page<=doc.numPages;page++){
   const pdfPage=await doc.getPage(page);const content=await pdfPage.getTextContent();let text='';
   for(const item of content.items){if(typeof item.str==='string'){text+=item.str+(item.hasEOL?'\n':' ');if(text.length>500000)throw Error('DOCUMENT_TOO_LARGE');}}
   bytes+=Buffer.byteLength(text,'utf8');if(bytes>512000)throw Error('DOCUMENT_TOO_LARGE');
   pages.push({page,text});pdfPage.cleanup();
  }
  parentPort.postMessage({pages});
 }finally{await task.destroy();}
})().catch(error=>parentPort.postMessage({error:error.name==='PasswordException'?'PDF_PASSWORD_REQUIRED':['PDF_PAGE_LIMIT','DOCUMENT_TOO_LARGE'].includes(error.message)?error.message:'INVALID_PDF'}));
`;

@Injectable()
export class DocumentParser {
  async parse(body: Uint8Array, contentType: string, signal: AbortSignal): Promise<DocumentPage[]> {
    signal.throwIfAborted();
    let pages: DocumentPage[];
    if (contentType === 'text/plain') {
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(body);
      } catch {
        throw new IngestionError('INVALID_TEXT');
      }
      if (text.includes('\u0000')) throw new IngestionError('INVALID_TEXT');
      if (Buffer.byteLength(text, 'utf8') > 512000) throw new IngestionError('DOCUMENT_TOO_LARGE');
      pages = [{ page: 1, text }];
    } else {
      if (!Buffer.from(body.subarray(0, 8)).toString('ascii').startsWith('%PDF-'))
        throw new IngestionError('INVALID_PDF');
      pages = await this.pdf(body, signal);
    }
    pages = pages.map((page) => ({ ...page, text: normalizeText(page.text) }));
    if (!pages.some((page) => page.text.trim()))
      throw new IngestionError(
        contentType === 'application/pdf' ? 'OCR_REQUIRED' : 'EMPTY_DOCUMENT',
      );
    return pages;
  }
  private pdf(body: Uint8Array, signal: AbortSignal): Promise<DocumentPage[]> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(parserCode, {
        eval: true,
        workerData: body,
        resourceLimits: {
          maxOldGenerationSizeMb: 256,
          maxYoungGenerationSizeMb: 32,
          stackSizeMb: 4,
        },
      });
      let settled = false;
      const finish = (error: Error | null, pages?: DocumentPage[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', aborted);
        void worker.terminate();
        if (error) reject(error);
        else resolve(pages ?? []);
      };
      const aborted = () => finish(new IngestionError('WORKER_INTERRUPTED', true));
      const timer = setTimeout(() => finish(new IngestionError('PDF_PROCESSING_LIMIT')), 20000);
      worker.once('message', (message: { pages?: DocumentPage[]; error?: string }) => {
        if (message.error) finish(new IngestionError(message.error));
        else if (!Array.isArray(message.pages)) finish(new IngestionError('INVALID_PDF'));
        else finish(null, message.pages);
      });
      worker.once('error', () => finish(new IngestionError('PDF_PROCESSING_LIMIT')));
      worker.once('exit', () => {
        if (!settled) finish(new IngestionError('PDF_PROCESSING_LIMIT'));
      });
      signal.addEventListener('abort', aborted, { once: true });
      if (signal.aborted) aborted();
    });
  }
}
export function normalizeText(text: string): string {
  return Array.from(text.normalize('NFC').replace(/\r\n?/g, '\n'))
    .filter(
      (character) =>
        character === '\n' ||
        character === '\t' ||
        (character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127),
    )
    .join('')
    .replace(/[\t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
