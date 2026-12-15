import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {CvPicker} from './cv-picker';
import {cvApi,CvApiError} from '@/lib/api/cv';
import {savedCv} from '../../../tests/fixtures/cv';
import type {CvSummary} from './types';
vi.mock('@/lib/api/cv',()=>({cvApi:{rename:vi.fn(),download:vi.fn()},CvApiError:class extends Error{constructor(message:string,public status:number){super(message);}}}));
beforeEach(()=>vi.clearAllMocks());

const cv=(id:string,file_name:string,created_at:string,changes:Partial<CvSummary>={}):CvSummary=>({...savedCv(id),file_name,created_at,...changes});
const active=cv('active','Active.pdf','2026-10-25T00:00:00Z',{profile_reviewed_effective_version:1});
const other=cv('other','Other.docx','2026-10-02T00:00:00Z',{file_type:'docx',profile_reviewed_effective_version:1});
const processing=cv('reading','Reading.pdf','2026-08-01T00:00:00Z',{status:'processing'});
function setup(cvs:CvSummary[]=[active,other,processing],shownId:string|null='active'){
 const props={cvs,activeId:'active',shownId,busy:false,token:'synthetic',preview:vi.fn(),makeActive:vi.fn(),review:vi.fn(),results:vi.fn(),remove:vi.fn(),saved:vi.fn(),refresh:vi.fn().mockResolvedValue(undefined)};
 const view=render(<div><CvPicker {...props}/><button type="button">Outside</button></div>);
 return {...props,view};
}
const trigger=()=>screen.getByRole('button',{name:/Switch CV/});

it('starts closed, shows the shown CV and opens a menu of saved CVs with the shown one ticked',()=>{
 setup();
 expect(screen.getByText('3 saved CVs')).toBeVisible();
 expect(trigger()).toHaveAttribute('aria-expanded','false');
 expect(trigger()).toHaveTextContent('Active.pdfActive · Reviewed · Uploaded 25 Oct');
 expect(screen.queryByRole('menu')).toBeNull();
 fireEvent.click(trigger());
 expect(trigger()).toHaveAttribute('aria-expanded','true');
 const menu=screen.getByRole('menu',{name:'Saved CVs'});
 const options=within(menu).getAllByRole('menuitemradio');
 expect(options.map(option=>option.textContent)).toEqual(['PDFActive.pdfUploaded 25 Oct · Active✓','DOCXOther.docxUploaded 2 Oct · Reviewed','PDFReading.pdfUploaded 1 Aug · Processing']);
 expect(options[0]).toBeChecked();expect(options[0]).toHaveFocus();
 expect(within(menu).getByRole('menuitem',{name:'Make active: Other.docx'})).toBeEnabled();
 expect(within(menu).queryByRole('menuitem',{name:'Make active: Reading.pdf'})).toBeNull();
 expect(within(menu).queryByRole('menuitem',{name:'Make active: Active.pdf'})).toBeNull();
 fireEvent.click(trigger());
 expect(screen.queryByRole('menu')).toBeNull();
});

it('closes on a pointer down outside, but not inside',()=>{
 setup();fireEvent.click(trigger());
 fireEvent.pointerDown(screen.getByRole('menu'));
 expect(screen.getByRole('menu')).toBeVisible();
 fireEvent.pointerDown(screen.getByRole('button',{name:'Outside'}));
 expect(screen.queryByRole('menu')).toBeNull();
 expect(trigger()).toHaveAttribute('aria-expanded','false');
});

it('closes on Escape and returns focus to the trigger, and moves through items with the arrow keys',()=>{
 setup();fireEvent.keyDown(trigger(),{key:'ArrowDown'});
 const menu=screen.getByRole('menu');
 expect(within(menu).getByRole('menuitemradio',{name:/Active\.pdf/})).toHaveFocus();
 fireEvent.keyDown(menu,{key:'ArrowDown'});
 expect(within(menu).getByRole('menuitemradio',{name:/Other\.docx/})).toHaveFocus();
 fireEvent.keyDown(menu,{key:'ArrowDown'});
 expect(within(menu).getByRole('menuitem',{name:'Make active: Other.docx'})).toHaveFocus();
 fireEvent.keyDown(menu,{key:'End'});
 expect(within(menu).getByRole('menuitemradio',{name:/Reading\.pdf/})).toHaveFocus();
 fireEvent.keyDown(menu,{key:'ArrowDown'});
 expect(within(menu).getByRole('menuitemradio',{name:/Active\.pdf/})).toHaveFocus();
 fireEvent.keyDown(menu,{key:'Escape'});
 expect(screen.queryByRole('menu')).toBeNull();
 expect(trigger()).toHaveFocus();
});

it('previews a chosen CV and makes a CV active from the menu, closing after each choice',()=>{
 const props=setup();fireEvent.click(trigger());
 fireEvent.click(screen.getByRole('menuitemradio',{name:/Other\.docx/}));
 expect(props.preview).toHaveBeenCalledWith('other');
 expect(screen.queryByRole('menu')).toBeNull();expect(trigger()).toHaveFocus();
 fireEvent.click(trigger());fireEvent.click(screen.getByRole('menuitemradio',{name:/Active\.pdf/}));
 expect(props.preview).toHaveBeenCalledTimes(1);
 fireEvent.click(trigger());fireEvent.click(screen.getByRole('menuitem',{name:'Make active: Other.docx'}));
 expect(props.makeActive).toHaveBeenCalledWith('other');expect(screen.queryByRole('menu')).toBeNull();
});

it('offers the shown CV’s details, review, rename and delete',()=>{
 const props=setup([active,other],'other');
 expect(trigger()).toHaveTextContent('Other.docxReviewed · Uploaded 2 Oct');
 fireEvent.click(screen.getByRole('button',{name:'View details'}));expect(props.results).toHaveBeenCalledWith('other');
 fireEvent.click(screen.getByRole('button',{name:'Refine CV'}));expect(props.review).toHaveBeenCalledWith(other);
 fireEvent.click(screen.getByRole('button',{name:'Make active'}));expect(props.makeActive).toHaveBeenCalledWith('other');
 fireEvent.click(screen.getByRole('button',{name:'Delete CV'}));expect(props.remove).toHaveBeenCalledWith(other);
});

it('shows a single saved CV as a plain line without a menu',()=>{
 setup([active]);
 expect(screen.getByText('1 saved CV')).toBeVisible();
 expect(screen.queryByRole('button',{name:/Switch CV/})).toBeNull();
 expect(screen.queryByRole('menu')).toBeNull();
 expect(screen.getByText('Active.pdf')).toBeVisible();
 expect(screen.getByText(/Active · Reviewed · Uploaded 25 Oct/)).toBeVisible();
 expect(screen.queryByRole('button',{name:'Make active'})).toBeNull();
});

it('offers processing status instead of details for a CV that is not ready',()=>{
 const props=setup([processing],'reading');
 expect(screen.queryByRole('button',{name:'View details'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'View processing status'}));
 expect(props.review).toHaveBeenCalledWith(processing);
});

it('saves a title independently of selection or review',async()=>{
 const props=setup([active]);vi.mocked(cvApi.rename).mockResolvedValue({...savedCv('active'),display_name:'Engineering CV'});
 fireEvent.click(screen.getByRole('button',{name:'Rename'}));fireEvent.change(screen.getByRole('textbox',{name:'CV title'}),{target:{value:' Engineering CV '}});fireEvent.click(screen.getByRole('button',{name:'Save title'}));
 await waitFor(()=>expect(props.saved).toHaveBeenCalledWith(expect.objectContaining({display_name:'Engineering CV'})));
 expect(cvApi.rename).toHaveBeenCalledWith('active',expect.objectContaining({display_name:'Engineering CV',expected_version:active.version}),'synthetic',expect.any(AbortSignal));expect(props.makeActive).not.toHaveBeenCalled();expect(props.review).not.toHaveBeenCalled();
 await waitFor(()=>expect(screen.queryByRole('textbox',{name:'CV title'})).toBeNull());
});

it('retains the draft title and exact request identity after a lost response',async()=>{
 setup([active]);vi.mocked(cvApi.rename).mockRejectedValue(new Error('Connection interrupted'));
 fireEvent.click(screen.getByRole('button',{name:'Rename'}));fireEvent.change(screen.getByRole('textbox',{name:'CV title'}),{target:{value:'Draft title'}});fireEvent.click(screen.getByRole('button',{name:'Save title'}));await screen.findByRole('alert');
 expect(screen.getByRole('textbox',{name:'CV title'})).toHaveValue('Draft title');fireEvent.click(screen.getByRole('button',{name:'Save title'}));await waitFor(()=>expect(cvApi.rename).toHaveBeenCalledTimes(2));expect(vi.mocked(cvApi.rename).mock.calls[0][1]).toEqual(vi.mocked(cvApi.rename).mock.calls[1][1]);
});

it('refreshes on a rename conflict while retaining the typed title',async()=>{
 const props=setup([active]);vi.mocked(cvApi.rename).mockRejectedValue(new CvApiError('CV changed',409));fireEvent.click(screen.getByRole('button',{name:'Rename'}));fireEvent.change(screen.getByRole('textbox',{name:'CV title'}),{target:{value:'My draft'}});fireEvent.click(screen.getByRole('button',{name:'Save title'}));await waitFor(()=>expect(props.refresh).toHaveBeenCalled());expect(screen.getByRole('textbox',{name:'CV title'})).toHaveValue('My draft');
});

it('closes on Escape even after focus has left the menu',()=>{
 setup();fireEvent.click(trigger());
 expect(screen.getByRole('menu')).toBeVisible();
 (document.activeElement as HTMLElement).blur();
 fireEvent.keyDown(document.body,{key:'Escape'});
 expect(screen.queryByRole('menu')).toBeNull();
 expect(trigger()).toHaveFocus();
});

it('handles a missing original without changing the active CV',async()=>{
 const props=setup([active,other],other.id);
 vi.mocked(cvApi.download).mockRejectedValue(new CvApiError('Not found',404));
 fireEvent.click(screen.getByRole('button',{name:'Download CV'}));
 expect(await screen.findByRole('status')).toHaveTextContent('Original file unavailable');
 expect(cvApi.download).toHaveBeenCalledWith(other.id,'docx','synthetic',expect.any(AbortSignal));
 expect(props.makeActive).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'View details'})).toBeEnabled();
});
