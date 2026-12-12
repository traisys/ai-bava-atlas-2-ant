import { getApiBaseUrl } from "../../api/config";
import type {
  SrealityApiError,
  SrealitySearchPreviewRequest,
  SrealitySearchPreviewResponse,
} from "./srealityTypes";

export class SrealityRequestError extends Error {
  public constructor(
    message: string,
    public readonly errorCode?: string,
  ) {
    super(message);
    this.name = "SrealityRequestError";
  }
}

export async function checkSrealityResultCount(
  request: SrealitySearchPreviewRequest,
): Promise<SrealitySearchPreviewResponse> {
  let response: Response;

  try {
    response = await fetch(`${getApiBaseUrl()}/api/sreality/search-preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });
  } catch {
    throw new SrealityRequestError("Unable to connect to the backend.");
  }

  const data = (await response.json()) as
    | SrealitySearchPreviewResponse
    | SrealityApiError;

  if (!response.ok) {
    const errorData = data as SrealityApiError;
    throw new SrealityRequestError(
      errorData.message ?? "Sreality request failed",
      errorData.errorCode,
    );
  }

  return data as SrealitySearchPreviewResponse;
}
