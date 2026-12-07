// Opened from the glasses menu: one page with the Card's numbers and a pointer to the Dashboard
// widget. Double tap opens the system exit dialog. Opened from the phone (settings), Folio leaves the
// glasses alone.
import {
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk';

const DOUBLE_CLICK = 3;
const W = 576;
const H = 288;

const page = (content: string) => ({
  containerTotalNum: 1,
  textObject: [
    new TextContainerProperty({
      xPosition: 8,
      yPosition: 8,
      width: W - 16,
      height: H - 16,
      borderWidth: 0,
      paddingLength: 0,
      containerID: 1,
      containerName: 'main',
      isEventCapture: 1,
      content,
    }),
  ],
});

export class GlassesPage {
  #bridge: EvenAppBridge;
  #shown = '';
  constructor(bridge: EvenAppBridge) {
    this.#bridge = bridge;
  }

  async start(first: string): Promise<void> {
    this.#shown = first;
    const r = await this.#bridge.createStartUpPageContainer(new CreateStartUpPageContainer(page(first)));
    // After a WebView reload the host still holds the page: a second create fails, rebuild instead.
    if (r !== 0) await this.#bridge.rebuildPageContainer(new RebuildPageContainer(page(first)));
    this.#bridge.onEvenHubEvent((e: EvenHubEvent) => {
      const item = e.textEvent ?? e.sysEvent;
      if ((item as { eventType?: number } | undefined)?.eventType === DOUBLE_CLICK) void this.#bridge.shutDownPageContainer(1);
    });
  }

  async show(text: string): Promise<void> {
    if (text === this.#shown) return;
    this.#shown = text;
    const ok = await this.#bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'main', content: text }));
    if (!ok) await this.#bridge.rebuildPageContainer(new RebuildPageContainer(page(text)));
  }
}
