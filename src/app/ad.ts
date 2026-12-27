import { afterNextRender, ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * One responsive AdSense unit. The AdSense script itself is loaded in index.html; each unit
 * asks it to fill the slot once the element is on the page.
 */
@Component({
  selector: 'app-ad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ins
      class="adsbygoogle"
      style="display:block"
      data-ad-client="ca-pub-6507053205673449"
      data-ad-slot="8389206307"
      data-ad-format="auto"
      data-full-width-responsive="true"
    ></ins>
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class Ad {
  constructor() {
    afterNextRender(() => {
      try {
        const queue = ((window as any).adsbygoogle ??= []);
        queue.push({});
      } catch {
        // Ad blockers and offline visits: the page works the same without the ad.
      }
    });
  }
}
