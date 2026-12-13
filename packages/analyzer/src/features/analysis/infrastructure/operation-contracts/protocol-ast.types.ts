import type ts from "typescript";

export type Dispatcher = ts.FunctionLikeDeclaration | ts.MethodSignature;

export interface RequestEntry {
  file: string;
  requestFile: string;
  requestType: string;
  dispatcher: string;
  handlerMap?: string;
 }

export interface IpcEntry {
  file: string;
  dispatcher: string;
  variant: string;
  bridgeExport: string;
  channel: string;
  handlerFile: string;
}
