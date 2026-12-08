import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from '../../App';
import { ArtworkImage } from '../../components/common/ArtworkImage';
import { ArtworkFramePreview } from '../../components/framing/ArtworkFramePreview';
import { Frame3DViewer } from '../../three/Frame3DViewer';
import { SEED_ARTWORKS } from '../../data/seedData';

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('Artwork-First Portfolio & Optional Framing Studio Integration Tests', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    sessionStorage.clear();
    window.history.pushState({}, '', '/');

    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    vi.stubGlobal('scrollTo', () => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,');
    const mockCtx = {
      setTransform: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      bezierCurveTo: () => {},
      ellipse: () => {},
      arc: () => {},
      rect: () => {},
      closePath: () => {},
      clip: () => {},
      save: () => {},
      restore: () => {},
      translate: () => {},
      rotate: () => {},
      fill: () => {},
      stroke: () => {},
      drawImage: () => {},
    } as unknown as CanvasRenderingContext2D;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => mockCtx) as never
    );

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('renders artwork-first homepage navigation, exhibition collection, and filters without framing clutter', async () => {
    await act(async () => {
      root.render(<App />);
    });

    // Primary navigation, brand name & tagline
    const headerText = container.querySelector('header')?.textContent ?? '';
    expect(headerText).toContain("Sid's Artverse");
    expect(headerText).toContain('Where imagination becomes art.');
    expect(document.title).toContain("Sid's Artverse");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toContain(
      'Siddhesh Gaonkar'
    );
    const navText = container.querySelector('header nav')?.textContent ?? '';
    expect(navText).toContain('Gallery');
    expect(navText).toContain('About');
    expect(navText).toContain('Journal');
    expect(navText).toContain('Commissions');
    expect(navText).toContain('Contact');

    // Public pages do not expose internal Admin setup messages
    expect(container.textContent).not.toContain('Add Portrait in Admin');
    expect(container.textContent).not.toContain('configurable in Studio Admin');
    expect(container.textContent).not.toContain('Local Demo Persistence');
    expect(container.textContent).not.toContain('Recent Notes');

    // Homepage shows user artwork + exhibition plates without "Preview Frame" or "Open Framing Studio"
    expect(container.textContent).toContain('Chhatrapati Shivaji Maharaj');
    expect(container.textContent).toContain('Shri Vitthal (Pandharpur Devotional Study)');
    expect(container.textContent).toContain('13 works');
    expect(container.textContent).not.toContain('Preview Frame');
    expect(container.textContent).not.toContain('Open Framing Studio');

    const acrylicTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (el) => el.textContent?.trim() === 'Acrylic'
    ) as HTMLButtonElement;
    await act(async () => {
      acrylicTab.click();
    });
    expect(container.textContent).toContain('2 works');

    const allTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (el) => el.textContent?.trim() === 'All Works'
    ) as HTMLButtonElement;
    await act(async () => {
      allTab.click();
    });

    const soldFilter = Array.from(container.querySelectorAll('button')).find(
      (el) => el.textContent?.trim() === 'Sold'
    ) as HTMLButtonElement;
    await act(async () => {
      soldFilter.click();
    });
    expect(container.textContent).toContain('1 work');
    expect(container.textContent).toContain('MS Dhoni (Graphite Portrait)');
  });

  it('supports direct unframed artwork inquiry without entering framing studio', async () => {
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj');

    await act(async () => {
      root.render(<App />);
    });

    // Framing configurator must NOT be visible initially on Artwork Detail Page
    expect(container.querySelector('#framing-studio')).toBeNull();
    expect(container.textContent).toContain('Inquire About Artwork');
    expect(container.textContent).toContain('Customize Frame');

    // Direct inquiry works unframed
    const inquireBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inquire About Artwork')
    ) as HTMLButtonElement;
    await act(async () => {
      inquireBtn.click();
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Unframed (Artwork Only)');
    expect(dialog!.textContent).toContain('₹25,000');

    const nameInput = dialog!.querySelector('input[type="text"]') as HTMLInputElement;
    const phoneInput = dialog!.querySelector('input[type="tel"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(nameInput, 'Kavya Menon');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(phoneInput, '+91 98200 11122');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const form = dialog!.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(dialog!.textContent).toContain('Inquiry & Quotation Saved');
  });

  it('opens optional framing studio on demand, preserves selection on return, and supports separated pricing', async () => {
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj');

    await act(async () => {
      root.render(<App />);
    });

    // Click "Customize Frame" to enter secondary Framing Studio
    const customizeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Customize Frame')
    ) as HTMLButtonElement;
    await act(async () => {
      customizeBtn.click();
    });

    expect(container.querySelector('#framing-studio')).not.toBeNull();
    expect(container.querySelector('canvas')).not.toBeNull();

    // Select a floater frame -> matboard buttons disabled
    const floaterBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('American Walnut Floater')
    ) as HTMLButtonElement;
    await act(async () => {
      floaterBtn.click();
    });
    const matBtn15 = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('1.5 in Mat')
    ) as HTMLButtonElement;
    expect(matBtn15.disabled).toBe(true);

    // Select Nordic Natural Oak -> enables matboard & updates separated quotation
    const oakBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nordic Natural Oak')
    ) as HTMLButtonElement;
    await act(async () => {
      oakBtn.click();
    });
    expect(matBtn15.disabled).toBe(false);

    await act(async () => {
      matBtn15.click();
    });
    // 16"x20" + 2*1.5 (mat) + 2*1.5 (oak) = 22" x 26"
    expect(container.textContent).toContain('22" × 26"');
    expect(container.textContent).toContain('Original Artwork Price');
    expect(container.textContent).toContain('Optional Frame');
    expect(container.textContent).toContain('Optional Matboard');

    // Switch to Room Preview mode
    const roomTab = Array.from(container.querySelectorAll('[role="tab"]')).find((b) =>
      b.textContent?.includes('Room Preview')
    ) as HTMLButtonElement;
    await act(async () => {
      roomTab.click();
    });
    expect(container.textContent).toContain('True Scale');

    // Return to Artwork Details without losing selection
    const returnBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Return to Artwork Details')
    ) as HTMLButtonElement;
    await act(async () => {
      returnBtn.click();
    });

    expect(container.querySelector('#framing-studio')).toBeNull();
    expect(container.textContent).toContain('Optional Framing Selected');
    expect(container.textContent).toContain('Nordic Natural Oak');
    expect(container.textContent).toContain('Modify Frame Preview');

    // Remove frame resets cleanly back to unframed
    const removeBtn = container.querySelector('button[aria-label="Remove optional frame"]') as HTMLButtonElement;
    await act(async () => {
      removeBtn.click();
    });
    expect(container.textContent).not.toContain('Optional Framing Selected');
    expect(container.textContent).toContain('Customize Frame');
  });

  it('displays sold artwork commission CTA and Admin leads + local demo notice', async () => {
    window.history.pushState({}, '', '/artwork/ms-dhoni-graphite-portrait');

    await act(async () => {
      root.render(<App />);
    });

    expect(container.textContent).toContain('Inquire About Similar Commission or Print');

    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/admin');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    expect(container.textContent).toContain('Local Demo — Not Protected for Production');
    expect(container.textContent).toContain('Artwork Catalogue (13)');
    expect(container.textContent).toContain('13 artworks have provisional metadata');

    const verifyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mark Verified')
    ) as HTMLButtonElement;
    expect(verifyBtn).toBeTruthy();
    await act(async () => {
      verifyBtn.click();
    });
    expect(container.textContent).toContain('12 artworks have provisional metadata');
  });

  it('filters exhibition archive by collection and supports full framed inquiry with WhatsApp URL', async () => {
    localStorage.setItem(
      'art_gallery_settings_v1',
      JSON.stringify({ whatsappNumber: '+91 98765 43210' })
    );

    await act(async () => {
      root.render(<App />);
    });

    const historicalCollectionBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Historical Portraits'
    ) as HTMLButtonElement;
    expect(historicalCollectionBtn).toBeTruthy();
    await act(async () => {
      historicalCollectionBtn.click();
    });
    expect(container.textContent).toContain('4 works');

    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj?customize=frame');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    const oakBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nordic Natural Oak')
    ) as HTMLButtonElement;
    await act(async () => {
      oakBtn.click();
    });

    const requestQuoteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inquire') || b.textContent?.includes('Quotation')
    ) as HTMLButtonElement;
    expect(requestQuoteBtn).toBeTruthy();
    await act(async () => {
      requestQuoteBtn.click();
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Nordic Natural Oak');

    const nameInput = dialog!.querySelector('input[type="text"]') as HTMLInputElement;
    const phoneInput = dialog!.querySelector('input[type="tel"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(nameInput, 'Rohan Kulkarni');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(phoneInput, '+91 98111 22334');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const form = dialog!.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const whatsappLink = dialog!.querySelector('a[href^="https://wa.me/"]') as HTMLAnchorElement;
    expect(whatsappLink).not.toBeNull();
    expect(whatsappLink.href).toContain('https://wa.me/919876543210?text=');
    expect(whatsappLink.href).toContain(encodeURIComponent('Nordic Natural Oak'));
  });

  it('renders /about with SG monogram, Virar location, WhatsApp, and hides unset contact rows on /contact', async () => {
    window.history.pushState({}, '', '/about');
    await act(async () => {
      root.render(<App />);
    });

    expect(container.textContent).toContain('Siddhesh Gaonkar');
    expect(container.textContent).toContain('SG');
    expect(container.textContent).toContain('Virar, Maharashtra, India');
    expect(container.textContent).toContain('+91 87932 42979');
    expect(container.textContent).not.toContain('Studio Admin');

    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/contact');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    expect(container.textContent).toContain('Virar, Maharashtra, India');
    expect(container.textContent).toContain('+91 87932 42979');
    expect(container.textContent).not.toContain('Email not yet configured');
    expect(container.textContent).not.toContain('Instagram URL not yet configured');
  });

  it('supports Admin Journal CRUD, enforces draft vs published visibility, and renders /journal/:slug', async () => {
    // Public /journal starts cleanly empty
    window.history.pushState({}, '', '/journal');
    await act(async () => {
      root.render(<App />);
    });
    expect(container.textContent).toContain('No journal entries have been published yet.');

    // Create a draft entry in Admin -> Journal
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/admin');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    const journalTab = Array.from(container.querySelectorAll('nav button')).find(
      (b) => b.textContent?.trim() === 'Journal'
    ) as HTMLButtonElement;
    await act(async () => {
      journalTab.click();
    });
    expect(container.textContent).toContain('No Studio Journal Entries Yet');

    const newEntryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('New Journal Entry')
    ) as HTMLButtonElement;
    await act(async () => {
      newEntryBtn.click();
    });

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const textAreaSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )!.set!;
    const titleInput = container.querySelector(
      'input[placeholder="Studio update or work-in-progress reflection"]'
    ) as HTMLInputElement;
    const excerptInput = container.querySelectorAll('textarea')[0] as HTMLTextAreaElement;
    const contentInput = container.querySelectorAll('textarea')[1] as HTMLTextAreaElement;

    await act(async () => {
      setter.call(titleInput, 'First Graphite Study Note');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      textAreaSetter.call(excerptInput, 'Notes from a quiet afternoon sketch.');
      excerptInput.dispatchEvent(new Event('input', { bubbles: true }));
      textAreaSetter.call(contentInput, 'First paragraph of genuine studio notes.');
      contentInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const saveDraftBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save as Draft')
    ) as HTMLButtonElement;
    await act(async () => {
      saveDraftBtn.click();
    });
    expect(container.textContent).toContain('First Graphite Study Note');
    expect(container.textContent).toContain('0 published · 1 drafts');

    // Draft MUST NOT appear on /journal or /journal/first-graphite-study-note or /
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/journal/first-graphite-study-note');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    expect(container.textContent).toContain('Journal Entry Not Found');

    // Publish it via Admin -> Journal
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/admin');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    const journalTab2 = Array.from(container.querySelectorAll('nav button')).find(
      (b) => b.textContent?.trim() === 'Journal'
    ) as HTMLButtonElement;
    await act(async () => {
      journalTab2.click();
    });
    const publishBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Publish'
    ) as HTMLButtonElement;
    await act(async () => {
      publishBtn.click();
    });
    expect(container.textContent).toContain('1 published · 0 drafts');

    // Now visible on /, /journal, and /journal/first-graphite-study-note
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    expect(container.textContent).toContain('Recent Notes');
    expect(container.textContent).toContain('First Graphite Study Note');

    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/journal/first-graphite-study-note');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    expect(container.textContent).toContain('First Graphite Study Note');
    expect(container.textContent).toContain('First paragraph of genuine studio notes.');
  });

  it('excludes historical artwork price from sold artwork framing quotation and aligns line items + WhatsApp', async () => {
    window.history.pushState({}, '', '/artwork/ms-dhoni-graphite-portrait?customize=frame');

    await act(async () => {
      root.render(<App />);
    });

    // MS Dhoni has basePriceINR: 12000 (12"x15"), status: 'sold', stretchedCanvas: false
    const oakBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nordic Natural Oak')
    ) as HTMLButtonElement;
    await act(async () => {
      oakBtn.click();
    });

    // 12"x15" + 1.5" mat (enabled on paper) + 1.5" Oak = 18"x21" -> perim = 78" = 7 ft -> 7*360 = ₹2,520
    // Mat = ((15*18) - (12*15))/144 * 120 = 90/144 * 120 = ₹75 -> Total = ₹2,595 (NOT 12,000 + 2,595!)
    expect(container.textContent).toContain('Discussed with Artist');
    expect(container.textContent).toContain('Estimated Framing Reference');
    expect(container.textContent).toContain('₹2,595');
    expect(container.textContent).not.toContain('₹14,595');
    expect(container.textContent).not.toContain('₹12,000');

    // Open Inquiry Modal and verify line items & saved total exclude ₹12,000
    const inquireBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inquire About Similar Commission or Print')
    ) as HTMLButtonElement;
    await act(async () => {
      inquireBtn.click();
    });

    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Discussed with Artist');
    expect(dialog.textContent).toContain('₹2,520');
    expect(dialog.textContent).toContain('₹75');
    expect(dialog.textContent).toContain('₹2,595');
    expect(dialog.textContent).not.toContain('₹14,595');

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const nameInput = dialog.querySelector('input[type="text"]') as HTMLInputElement;
    const phoneInput = dialog.querySelector('input[type="tel"]') as HTMLInputElement;
    await act(async () => {
      setter.call(nameInput, 'Siddharth Verma');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(phoneInput, '+91 98201 33445');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const whatsappLink = dialog.querySelector('a[href^="https://wa.me/"]') as HTMLAnchorElement;
    const decodedMsg = decodeURIComponent(whatsappLink.href.split('text=')[1]);
    expect(decodedMsg).toContain('Discussed with Artist');
    expect(decodedMsg).toContain('₹2,595');
    expect(decodedMsg).not.toContain('₹12,000');
    expect(decodedMsg).not.toContain('₹14,595');
  });

  it('omits Offer prices for provisional artworks, preserves confirmed Offer schema, and attributes Siddhesh Gaonkar', async () => {
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj');
    await act(async () => {
      root.render(<App />);
    });

    expect(container.textContent).toContain('Estimated Studio Price (Unframed)');
    expect(container.textContent).toContain('details confirmed on inquiry');

    const provisionalScript = document.getElementById('gallery-structured-data');
    expect(provisionalScript).not.toBeNull();
    const provisionalJson = JSON.parse(provisionalScript!.textContent || '{}');
    expect(provisionalJson['@type']).toBe('VisualArtwork');
    expect(provisionalJson.creator?.name).toBe('Siddhesh Gaonkar');
    expect(provisionalJson.offers).toBeUndefined();

    // Mark artwork confirmed (isProvisional: false) and reload on a different slug then navigate
    const { updateArtwork } = await import('../../services/storageService');
    updateArtwork('art-sketchupsid-vitthal', { isProvisional: false });

    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/artwork/shri-vitthal-pandharpur-study');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    const confirmedScript = document.getElementById('gallery-structured-data');
    const confirmedJson = JSON.parse(confirmedScript!.textContent || '{}');
    expect(confirmedJson['@type']).toBe('VisualArtwork');
    expect(confirmedJson.creator?.name).toBe('Siddhesh Gaonkar');
    expect(confirmedJson.offers?.priceCurrency).toBe('INR');
    expect(confirmedJson.offers?.price).toBe(18000);
  });

  it('resets InquiryModal confirmation on artwork switch while retaining contact draft in sessionStorage, and validates commission phones', async () => {
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj');
    await act(async () => {
      root.render(<App />);
    });

    // Open inquiry modal, type draft contact details (plus note), close without submitting, then reopen
    let inquireBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inquire About Artwork')
    ) as HTMLButtonElement;
    await act(async () => {
      inquireBtn.click();
    });

    let dialog = container.querySelector('[role="dialog"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const textAreaSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )!.set!;

    await act(async () => {
      const nameInput = dialog.querySelector('input[type="text"]') as HTMLInputElement;
      const phoneInput = dialog.querySelector('input[type="tel"]') as HTMLInputElement;
      const emailInput = dialog.querySelector('input[type="email"]') as HTMLInputElement;
      const notesInput = dialog.querySelector('textarea') as HTMLTextAreaElement;

      setter.call(nameInput, 'Priya Nair');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(phoneInput, '+91 98222 11223');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(emailInput, 'priya@example.com');
      emailInput.dispatchEvent(new Event('input', { bubbles: true }));
      textAreaSetter.call(notesInput, 'Private delivery note');
      notesInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Close modal -> reopen: name/phone/email restored from sessionStorage, notes NOT persisted
    const closeBtn = dialog.querySelector('button[aria-label="Close inquiry modal"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    expect(sessionStorage.getItem('sketchupsid_inquiry_draft_v1')).not.toContain('Private delivery note');

    await act(async () => {
      inquireBtn.click();
    });
    dialog = container.querySelector('[role="dialog"]')!;
    expect((dialog.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('Priya Nair');
    expect((dialog.querySelector('input[type="tel"]') as HTMLInputElement).value).toBe('+91 98222 11223');
    expect((dialog.querySelector('input[type="email"]') as HTMLInputElement).value).toBe('priya@example.com');
    expect((dialog.querySelector('textarea') as HTMLTextAreaElement).value).toBe('');

    // Submit on Shivaji -> switches confirmation screen; navigating to Vitthal resets submitted state
    await act(async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(dialog.textContent).toContain('Inquiry & Quotation Saved');

    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/artwork/shri-vitthal-pandharpur-study');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    inquireBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inquire About Artwork')
    ) as HTMLButtonElement;
    await act(async () => {
      inquireBtn.click();
    });
    dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain('Inquiry & Quotation Saved');
    expect((dialog.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('Priya Nair');

    // Commission phone validation rejects < 7 digits and formats WhatsApp without ₹0
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/commission');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    const commForm = container.querySelector('form')!;
    await act(async () => {
      const cName = commForm.querySelector('input[type="text"]') as HTMLInputElement;
      const cPhone = commForm.querySelector('input[type="tel"]') as HTMLInputElement;
      setter.call(cName, 'Aniket Joshi');
      cName.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(cPhone, '12345');
      cPhone.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      commForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('at least 7 digits');
    expect(container.textContent).not.toContain('Commission Brief Recorded');

    await act(async () => {
      const cPhone = commForm.querySelector('input[type="tel"]') as HTMLInputElement;
      setter.call(cPhone, '+91 98200 77889');
      cPhone.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      commForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('Commission Brief Recorded');
    const commWaLink = container.querySelector('a[href^="https://wa.me/"]') as HTMLAnchorElement;
    const decodedCommMsg = decodeURIComponent(commWaLink.href.split('text=')[1]);
    expect(decodedCommMsg).not.toContain('₹0');
    expect(decodedCommMsg).toContain('Custom quote based on size and medium');
  });

  it('persists framing selections in URL parameters, restores on reload, and falls back safely on invalid params', async () => {
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj?customize=frame');
    await act(async () => {
      root.render(<App />);
    });

    // Change frame -> URL updates
    const oakBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nordic Natural Oak')
    ) as HTMLButtonElement;
    await act(async () => {
      oakBtn.click();
    });
    expect(window.location.search).toContain('frame=frame-natural-oak');

    // Change matboard width, color, glazing, and view mode -> URL updates
    const matBtn25 = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('2.5 in Mat')
    ) as HTMLButtonElement;
    await act(async () => {
      matBtn25.click();
    });
    expect(window.location.search).toContain('mat=2.5');

    const charcoalBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Charcoal')
    ) as HTMLButtonElement;
    await act(async () => {
      charcoalBtn.click();
    });
    expect(window.location.search).toContain('matColor=charcoal');

    const museumGlassBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Museum Anti-Reflective Glass')
    ) as HTMLButtonElement;
    await act(async () => {
      museumGlassBtn.click();
    });
    expect(window.location.search).toContain('glazing=museum-glass');

    const roomTab = Array.from(container.querySelectorAll('[role="tab"]')).find((b) =>
      b.textContent?.includes('Room Preview')
    ) as HTMLButtonElement;
    await act(async () => {
      roomTab.click();
    });
    expect(window.location.search).toContain('view=room');

    // Simulated refresh: remount App at the exact current URL
    const savedUrl = `${window.location.pathname}${window.location.search}`;
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', savedUrl);
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    expect(container.querySelector('#framing-studio')).not.toBeNull();
    expect(container.textContent).toContain('Nordic Natural Oak (OAK-NAT-03)');
    expect(container.textContent).toContain('2.5" archival');
    expect(container.textContent).toContain('Museum Anti-Reflective Glass');
    expect(container.textContent).toContain('True Scale');

    // Invalid URL params & incompatible floater on paper work fall back safely
    await act(async () => {
      root.unmount();
    });
    window.history.pushState(
      {},
      '',
      '/artwork/shri-ganesha-colored-pencil?customize=frame&frame=frame-floater-walnut&mat=99&matColor=invalid&glazing=bad&view=unknown'
    );
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    expect(container.querySelector('#framing-studio')).not.toBeNull();
    expect(container.textContent).toContain('No Frame (Unframed Artwork)');
    expect(container.querySelector('canvas')).not.toBeNull();
  });

  it('opens fullscreen lightbox with Escape and backdrop-only close while preserving aspect ratio', async () => {
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj');
    await act(async () => {
      root.render(<App />);
    });

    const trigger = container.querySelector(
      'button[aria-label*="Inspect Chhatrapati Shivaji Maharaj"]'
    ) as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger.click();
    });

    let lightbox = container.querySelector(
      '[role="dialog"][aria-label*="Fullscreen Artwork View"]'
    ) as HTMLElement;
    expect(lightbox).not.toBeNull();
    expect(document.body.style.overflow).toBe('hidden');

    // Image preserves natural aspect ratio (object-contain) and clicking image does NOT close lightbox
    const lightboxImg = lightbox.querySelector('img') as HTMLImageElement;
    expect(lightboxImg).not.toBeNull();
    expect(lightboxImg.className).toContain('object-contain');
    await act(async () => {
      lightboxImg.click();
    });
    expect(
      container.querySelector('[role="dialog"][aria-label*="Fullscreen Artwork View"]')
    ).not.toBeNull();

    // Backdrop click closes lightbox and restores body overflow
    await act(async () => {
      lightbox.click();
    });
    expect(
      container.querySelector('[role="dialog"][aria-label*="Fullscreen Artwork View"]')
    ).toBeNull();
    expect(document.body.style.overflow).toBe('');

    // Reopen and verify Escape key + Close button behavior
    await act(async () => {
      trigger.click();
    });
    expect(
      container.querySelector('[role="dialog"][aria-label*="Fullscreen Artwork View"]')
    ).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(
      container.querySelector('[role="dialog"][aria-label*="Fullscreen Artwork View"]')
    ).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('shows neutral loading/error states without synthetic paintings and omits unconfirmed oil claims', async () => {
    // Broken / empty image renders neutral placeholder without synthetic data:image fallback
    await act(async () => {
      root.render(
        <div>
          <ArtworkImage
            artwork={{
              id: 'broken-test',
              title: 'Broken Test Artwork',
              medium: 'Acrylic on Canvas',
              widthInches: 16,
              heightInches: 20,
              imageUrl: 'https://invalid.example.invalid/missing.jpg',
            }}
          />
          <ArtworkFramePreview
            artwork={{ ...SEED_ARTWORKS[0], imageUrl: '' }}
            artWidthInches={16}
            artHeightInches={20}
            frame={null}
            matboardWidth={0}
            matboardColor="museum-white"
            glazingId="none"
          />
          <Frame3DViewer
            artwork={{ ...SEED_ARTWORKS[0], imageUrl: '' }}
            artWidthInches={16}
            artHeightInches={20}
            frame={null}
            matboardWidth={0}
            matboardColor="museum-white"
            glazingId="none"
          />
        </div>
      );
    });

    const imgEl = container.querySelector('img') as HTMLImageElement;
    expect(imgEl).not.toBeNull();
    await act(async () => {
      imgEl.dispatchEvent(new Event('error'));
    });

    expect(container.textContent).toContain('Artwork preview unavailable');
    expect(container.textContent).toContain('3D artwork texture unavailable');
    expect(container.querySelector('img')).toBeNull();

    // Commission medium options contain zero unsupported Oil / Watercolor claims
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/commission');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    const datalistHtml = container.querySelector('#commission-medium-options')?.innerHTML ?? '';
    expect(datalistHtml).not.toContain('Oil on Canvas');
    expect(datalistHtml).not.toContain('Watercolor');
    expect(container.textContent).not.toContain('Oil on Canvas');
  });

  it('supports gallery search, dynamic mediums, sorting, clear-all, and URL state restoration across reloads', async () => {
    await act(async () => {
      root.render(<App />);
    });

    // Dynamic mediums exclude Oil and Watercolor
    const tabsText = Array.from(container.querySelectorAll('[role="tab"]')).map((el) =>
      el.textContent?.trim()
    );
    expect(tabsText).toContain('Acrylic');
    expect(tabsText).toContain('Mixed Media');
    expect(tabsText).toContain('Prints');
    expect(tabsText).not.toContain('Oil');
    expect(tabsText).not.toContain('Watercolor');

    // Type search query + change medium + change sort
    const searchInput = container.querySelector('input[aria-label="Search artworks"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(searchInput, 'shivaji');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain('3 works');

    const mixedTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (el) => el.textContent?.trim() === 'Mixed Media'
    ) as HTMLButtonElement;
    await act(async () => {
      mixedTab.click();
    });
    expect(container.textContent).toContain('1 work');
    expect(container.textContent).toContain('Chhatrapati Shivaji Maharaj (Ink & Saffron Study)');

    const sortSelect = container.querySelector('select[aria-label="Sort artworks"]') as HTMLSelectElement;
    await act(async () => {
      sortSelect.value = 'price-desc';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('Provisional artwork prices are studio estimates');

    // Wait >150ms so debounced q param writes to URL, then simulate page reload
    await act(async () => {
      await new Promise((r) => setTimeout(r, 180));
    });
    const savedSearchUrl = `${window.location.pathname}${window.location.search}`;
    expect(savedSearchUrl).toContain('q=shivaji');
    expect(savedSearchUrl).toContain('medium=Mixed+Media');
    expect(savedSearchUrl).toContain('sort=price-desc');

    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', savedSearchUrl);
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    expect((container.querySelector('input[aria-label="Search artworks"]') as HTMLInputElement).value).toBe(
      'shivaji'
    );
    expect(container.textContent).toContain('1 work');

    // Clear all filters restores full 13-work gallery
    const clearAllBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Clear All Filters'
    ) as HTMLButtonElement;
    await act(async () => {
      clearAllBtn.click();
    });
    expect(container.textContent).toContain('13 works');
  });

  it('renders Previous/Next artwork navigation and More from the Exhibition excluding current work', async () => {
    // First artwork -> shows "First Exhibition Plate" and "Next: ..."
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj');
    await act(async () => {
      root.render(<App />);
    });
    expect(container.textContent).toContain('First Exhibition Plate');
    expect(container.textContent).toContain('Plate 01 of 13');
    expect(container.textContent).toContain('Next: Shri Vitthal (Pandharpur Devotional Study)');
    expect(container.textContent).toContain('More from the Exhibition');

    // Related cards section must NOT link back to the current artwork
    const relatedSection = container.querySelector('section[aria-labelledby="more-exhibition-heading"]')!;
    const relatedHrefs = Array.from(relatedSection.querySelectorAll('a')).map((a) =>
      a.getAttribute('href')
    );
    expect(relatedHrefs).not.toContain('/artwork/chhatrapati-shivaji-maharaj');

    // Middle artwork -> both Previous and Next present; Last artwork -> "Final Exhibition Plate"
    await act(async () => {
      root.unmount();
    });
    window.history.pushState({}, '', '/artwork/portrait-study-eyewear-graphite');
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    expect(container.textContent).toContain('Plate 13 of 13');
    expect(container.textContent).toContain('Final Exhibition Plate');
    expect(container.textContent).toContain('Previous: Portrait Study — Colored Pencil');
  });

  it('provides frame browsing counter, compact/expand preview toggle, and neutral shipping wording', async () => {
    window.history.pushState({}, '', '/artwork/chhatrapati-shivaji-maharaj?customize=frame');
    await act(async () => {
      root.render(<App />);
    });

    // Initial unframed selection shows "1 of 8"
    expect(container.textContent).toContain('1 of 8');

    const oakBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nordic Natural Oak')
    ) as HTMLButtonElement;
    await act(async () => {
      oakBtn.click();
    });
    expect(container.textContent).toContain('4 of 8');

    // Mobile Expand / Compact preview toggle updates aria-pressed & height class
    const expandBtn = container.querySelector(
      'button[aria-label="Expand preview"]'
    ) as HTMLButtonElement;
    expect(expandBtn).not.toBeNull();
    expect(expandBtn.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      expandBtn.click();
    });
    const compactBtn = container.querySelector(
      'button[aria-label="Compact preview"]'
    ) as HTMLButtonElement;
    expect(compactBtn).not.toBeNull();
    expect(compactBtn.getAttribute('aria-pressed')).toBe('true');

    // Neutral shipping & protective packaging wording without invented delivery claims
    expect(container.textContent).toContain(
      'Shipping, protective packaging, and delivery arrangements are confirmed directly during inquiry.'
    );
    expect(container.textContent).not.toContain('Free shipping');

    // Open Inquiry Modal & verify shipping wording + Escape close restores body scroll
    const inquireBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inquire About Artwork')
    ) as HTMLButtonElement;
    await act(async () => {
      inquireBtn.click();
    });
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(
      'Shipping and protective packaging arrangements will be confirmed with the artist during inquiry.'
    );
    expect(document.body.style.overflow).toBe('hidden');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });
});
