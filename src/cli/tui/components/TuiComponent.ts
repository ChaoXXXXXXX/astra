export interface TuiRenderContext {
  width?: number;
}

export interface TuiComponent {
  id: string;
  title: string;
  render(context?: TuiRenderContext): string[];
}

export function renderComponent(component: TuiComponent, context: TuiRenderContext = {}): string {
  return component.render(context).join('\n');
}
