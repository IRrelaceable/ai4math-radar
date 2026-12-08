import {afterEach, expect, it, vi} from 'vitest';
import {pdfEvidence} from './evidence';

const {getDocumentProxy} = vi.hoisted(() => ({getDocumentProxy:vi.fn()}));
vi.mock('unpdf', () => ({getDocumentProxy}));
afterEach(() => {vi.useRealTimers();vi.resetAllMocks();});

it('times out an unresolved PDF worker rather than leaving the caller pending', async () => {
  vi.useFakeTimers();
  getDocumentProxy.mockImplementation(() => new Promise(() => {}));
  const result=expect(pdfEvidence(new Response('pdf'))).rejects.toThrow('PDF evidence parsing timed out');
  await vi.waitFor(()=>expect(getDocumentProxy).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(30_001);
  await result;
});

it('bounds a stuck page and starts document cleanup once', async () => {
  vi.useFakeTimers();
  const destroy=vi.fn(async()=>{});
  getDocumentProxy.mockResolvedValue({numPages:1,getPage:()=>new Promise(()=>{}),destroy});
  const result=expect(pdfEvidence(new Response('pdf'))).rejects.toThrow('PDF evidence parsing timed out');
  await vi.waitFor(()=>expect(getDocumentProxy).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(30_001);
  await result;
  expect(destroy).toHaveBeenCalledTimes(1);
});

it('releases a document that arrives after the deadline', async () => {
  vi.useFakeTimers();
  const destroy=vi.fn(async()=>{});
  let resolve!:(value:unknown)=>void;
  getDocumentProxy.mockImplementation(()=>new Promise(done=>{resolve=done;}));
  const result=expect(pdfEvidence(new Response('pdf'))).rejects.toThrow('PDF evidence parsing timed out');
  await vi.waitFor(()=>expect(getDocumentProxy).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(30_001);
  await result;
  resolve({numPages:1,destroy});
  await vi.advanceTimersByTimeAsync(0);
  expect(destroy).toHaveBeenCalledTimes(1);
});

it('also bounds unresolved document cleanup', async () => {
  vi.useFakeTimers();
  const destroy=vi.fn(()=>new Promise<void>(()=>{}));
  getDocumentProxy.mockResolvedValue({numPages:0,destroy});
  const result=expect(pdfEvidence(new Response('pdf'))).rejects.toThrow('PDF evidence parsing timed out');
  await vi.waitFor(()=>expect(destroy).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(30_001);
  await result;
  expect(destroy).toHaveBeenCalledOnce();
});

it('extracts text and references and releases the completed document', async () => {
  const destroy=vi.fn(async()=>{}),cleanup=vi.fn();
  getDocumentProxy.mockResolvedValue({numPages:1,destroy,getPage:async()=>({
    getTextContent:async()=>({items:[{str:'A formal proof'}]}),
    getAnnotations:async()=>[{url:'https://example.org/paper'},{url:'javascript:ignored'}],cleanup,
  })});
  await expect(pdfEvidence(new Response('pdf'))).resolves.toEqual({text:'A formal proof',references:['https://example.org/paper']});
  expect(cleanup).toHaveBeenCalledOnce();
  expect(destroy).toHaveBeenCalledOnce();
});
