import { listTuiCommands, type TuiCommandGroup } from '../TuiCommandCatalog.js';
import { createTuiTheme } from '../TuiTheme.js';
import { section } from './TuiLayout.js';

export function renderCommandPalette(options: { color?: boolean } = {}): string {
  const theme = createTuiTheme(options);
  const groups: TuiCommandGroup[] = ['Workbench', 'Sessions', 'Panels', 'Agent'];
  return [
    theme.heading('Command Palette'),
    ...groups.flatMap((group) =>
      section(
        group === 'Panels' ? 'Capability Panels' : group,
        listTuiCommands()
          .filter((command) => command.group === group)
          .map((command) => {
            const usage = `${command.name}${command.args ? ` ${command.args}` : ''}`.padEnd(24);
            return `${theme.accent(usage)} ${theme.muted(command.description)}`;
          }),
        options,
      ),
    ),
    theme.muted('Tab completes slash commands. Enter runs the selected command or prompt.'),
  ].join('\n');
}
