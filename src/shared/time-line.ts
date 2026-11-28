import { Container, Spacer, Text } from "@earendil-works/pi-tui";

/**
 * 空行与时间行二选一的一行：resolve 给出文本就换成暗色时间行，否则保持空行，行数不变。
 * pi 在消息的每个可见块前放一个空行，消息 / 思考 / 工具 / 正文的时间都借这一行显示。
 * 每帧 render 时重算——流式期间 spinner 已在驱动重绘，不用自起定时器。
 */
export class TimeLine extends Container {
  private readonly spacer = new Spacer(1);
  private readonly text: Text;
  private last: string | undefined;

  constructor(
    private readonly resolve: () => string | undefined,
    pad: number,
    private readonly style: (text: string) => string,
  ) {
    super();
    this.text = new Text("", pad, 0);
    this.addChild(this.spacer);
  }

  override render(width: number): readonly string[] {
    const next = this.resolve();
    if (next !== this.last) {
      this.last = next;
      this.clear();
      if (next === undefined) {
        this.addChild(this.spacer);
      } else {
        this.text.setText(this.style(next));
        this.addChild(this.text);
      }
    }
    return super.render(width);
  }
}
