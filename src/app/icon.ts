import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Draws one of the SVGs in public/icons in the current text colour. */
@Component({
  selector: 'app-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
  host: {
    'aria-hidden': 'true',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
    '[style.mask-image]': 'url()',
    '[style.-webkit-mask-image]': 'url()',
  },
  styles: `
    :host {
      display: inline-block;
      flex: none;
      background: currentColor;
      mask: center / contain no-repeat;
      -webkit-mask: center / contain no-repeat;
    }
  `,
})
export class Icon {
  readonly name = input.required<string>();
  readonly size = input(20);
  protected readonly url = computed(() => `url(icons/${this.name()}.svg)`);
}
