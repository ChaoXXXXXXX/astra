export class VibeError extends Error {
  constructor(
    message: string,
    readonly code = 'VIBE_ERROR',
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ConfigError extends VibeError {
  constructor(message: string, details?: unknown) {
    super(message, 'CONFIG_ERROR', details);
  }
}

export class PermissionError extends VibeError {
  constructor(message: string, details?: unknown) {
    super(message, 'PERMISSION_ERROR', details);
  }
}

export class ToolError extends VibeError {
  constructor(message: string, details?: unknown) {
    super(message, 'TOOL_ERROR', details);
  }
}

export class PatchError extends VibeError {
  constructor(message: string, details?: unknown) {
    super(message, 'PATCH_ERROR', details);
  }
}

export class SessionError extends VibeError {
  constructor(message: string, details?: unknown) {
    super(message, 'SESSION_ERROR', details);
  }
}
