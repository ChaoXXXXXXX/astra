import React from 'react';
import { render } from 'ink';
import type { TuiWorkbenchOptions } from '../TuiTypes.js';
import { InkTuiApp } from './InkTuiApp.js';

interface TtyLikeStream {
  isTTY?: boolean;
}

export interface InkTuiRuntimeProbe {
  stdin?: TtyLikeStream;
  stdout?: TtyLikeStream;
  legacyEnv?: string | undefined;
  ciEnv?: string | undefined;
}

export function shouldUseInkTui(probe: InkTuiRuntimeProbe = {}): boolean {
  const stdin = probe.stdin ?? process.stdin;
  const stdout = probe.stdout ?? process.stdout;
  const ciEnv = probe.ciEnv ?? process.env.CI;
  return Boolean(stdin.isTTY && stdout.isTTY && probe.legacyEnv !== '1' && ciEnv !== 'true');
}

export async function runInkTui(options: TuiWorkbenchOptions, version: string): Promise<void> {
  const instance = render(<InkTuiApp options={options} version={version} />, {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    alternateScreen: true,
    interactive: true,
    exitOnCtrlC: true,
  });
  await instance.waitUntilExit();
}
