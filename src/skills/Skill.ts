export interface Skill {
  name: string;
  description: string;
  tools: string[];
  permissionPreset?: string;
  body: string;
  path: string;
  source: 'project' | 'user' | 'plugin';
}
