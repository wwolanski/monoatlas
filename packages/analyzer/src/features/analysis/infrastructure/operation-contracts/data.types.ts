export interface CancellationEntry { file: string; operation: string; implementation: string }

export interface ResponseEntry { file: string; adapter: string; operation?: string; readers?: readonly string[] }

export interface ProjectionEntry { file: string; adapter: string; port: string }
