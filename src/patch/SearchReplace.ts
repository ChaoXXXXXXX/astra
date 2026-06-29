export function searchReplace(content: string, search: string, replace: string): string {
  if (!content.includes(search)) {
    throw new Error('Search text not found');
  }
  return content.replace(search, replace);
}
