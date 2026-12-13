export interface Membership<T> {
  applicableProjects(filename: string): T[];
  projectsForFile(this: void, filename: string): T[];
  projectsForOutput(filename: string, workspaceId: string): T[];
  hasFile(project: T, filename: string): boolean;
}
