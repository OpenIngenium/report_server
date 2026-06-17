function getHttpErrorMessage(statusCode, context = 'operation') {
  const errorMessages = {
    400: `Bad request: The ${context} request was malformed or invalid. Please check the data and try again.`,
    401: `Authentication failed: Invalid or expired credentials. Please log in again.`,
    403: `Access denied: You do not have permission to perform this ${context}. Please contact support if you believe this is an error.`,
    404: `Not found: The requested resource for ${context} could not be found. It may have been deleted or moved.`,
    408: `Request timeout: The ${context} took too long to complete. Please try again.`,
    409: `Conflict: The ${context} conflicts with the current state of the server. Please refresh and try again.`,
    413: `Payload too large: The file or request body is too large. Please reduce the size or contact support to increase the limit.`,
    415: `Unsupported media type: The file format is not supported for ${context}. Please use a different format.`,
    422: `Unprocessable entity: The ${context} data is valid but cannot be processed. Please verify the content.`,
    429: `Too many requests: Rate limit exceeded. Please wait a moment and try again.`,
    500: `Internal server error: An unexpected error occurred during ${context}. Please try again later or contact support.`,
    502: `Bad gateway: The server received an invalid response. Please try again later.`,
    503: `Service unavailable: The server is temporarily unavailable. Please try again in a few moments.`,
    504: `Gateway timeout: The server did not respond in time. Please try again later.`,
  };

  return errorMessages[statusCode] || `An error occurred during ${context} (HTTP ${statusCode}). Please try again or contact support.`;
}

function getUploadErrorMessage(error, bufferSizeMB, uploadType = 'PDF') {
  if (error.response && error.response.status) {
    const statusCode = error.response.status;
    const baseMessage = getHttpErrorMessage(statusCode, 'upload');
    
    if (statusCode === 413) {
      return `${uploadType} upload failed: File size (${bufferSizeMB} MB) exceeds the maximum allowed size. ${baseMessage}`;
    }
    
    return `${uploadType} upload failed (HTTP ${statusCode}): ${baseMessage}`;
  }
  
  if (error.code === 'ECONNREFUSED') {
    return `${uploadType} upload failed: Unable to connect to the file server. The server may be down. Please contact support.`;
  }
  
  if (error.code === 'ETIMEDOUT' || error.code === 'ESOCKETTIMEDOUT') {
    return `${uploadType} upload failed: Connection to the file server timed out. Please try again or contact support if the issue persists.`;
  }
  
  if (error.code === 'ENOTFOUND') {
    return `${uploadType} upload failed: File server not found. Please contact support.`;
  }
  
  if (error.code === 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED' || error.message.includes('maxBodyLength')) {
    return `${uploadType} upload failed: File size (${bufferSizeMB} MB) exceeds the maximum allowed size. Please contact support to increase the upload limit or reduce the report size.`;
  }
  
  return `${uploadType} upload failed: ${error.message}. Please try again or contact support if the issue persists.`;
}

module.exports = {
  getHttpErrorMessage,
  getUploadErrorMessage
};
