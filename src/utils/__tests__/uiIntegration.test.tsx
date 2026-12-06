import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from '../../App';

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

    // Primary navigation & brand name
    expect(container.querySelector('header')?.textContent).toContain('SKETCH_UP_SID');
    const navText = container.querySelector('header nav')?.textContent ?? '';
    expect(navText).toContain('Gallery');
    expect(navText).toContain('About');
    expect(navText).toContain('Commissions');
    expect(navText).toContain('Contact');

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
});
