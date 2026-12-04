declare module "osrm-text-instructions" {
  export interface OsrmStepInput {
    maneuver: {
      type: string;
      modifier?: string | undefined;
      bearing_after?: number | undefined;
      location?: [number, number] | number[] | undefined;
      exit?: number | undefined;
    };
    name?: string | undefined;
    ref?: string | undefined;
    mode?: string | undefined;
    driving_side?: string | undefined;
    rotary_name?: string | undefined;
    destinations?: string | undefined;
    exits?: string | undefined;
    junction_name?: string | undefined;
  }

  export interface OsrmInstructionCompiler {
    compile(
      language: string,
      step: OsrmStepInput,
      opts?: {
        legIndex?: number;
        legCount?: number;
        classes?: string[];
        waypointName?: string;
      },
    ): string;
  }

  export default function createCompiler(version: string): OsrmInstructionCompiler;
}
