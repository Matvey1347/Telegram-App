import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { StreamResponseService } from '@api/common/stream/stream-response.service';
import {
  FinanceConsumerAuthGuard,
  type FinanceImportRequest,
} from '@consumer-finance/api/portability/finance-consumer-auth.guard';
import type { ConsumerFinanceImportRunResponse } from '@telegram-system/shared';
import { FinanceImportRunsService } from '@consumer-finance/api/portability/finance-import-runs.service';
import { readFinanceImportUpload } from '@consumer-finance/api/portability/finance-import-upload';
import { FinanceImportService } from '@consumer-finance/api/portability/finance-import.service';
import { assertFinanceReplacementAvailable } from '@consumer-finance/api/portability/finance-replacement-pause';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

const FINANCE_IMPORT_FILE = FileInterceptor('file', {
  limits: { fileSize: MAX_IMPORT_BYTES, files: 1 },
  fileFilter: (_request, file, callback) => {
    const accepted =
      file.mimetype === 'application/json' ||
      file.mimetype === 'text/json' ||
      file.mimetype === 'text/plain' ||
      file.originalname.toLowerCase().endsWith('.json');
    callback(
      accepted
        ? null
        : new BadRequestException('Only JSON files are supported'),
      accepted,
    );
  },
});

@Controller('finance-bots/:botId')
@UseGuards(FinanceConsumerAuthGuard)
export class FinanceImportController {
  constructor(
    private readonly imports: FinanceImportService,
    private readonly streams: StreamResponseService,
    private readonly runs: FinanceImportRunsService,
  ) {}

  @Post('import-stream')
  @UseInterceptors(FINANCE_IMPORT_FILE)
  streamImport(
    @Req() request: FinanceImportRequest,
    @Res() response: Response,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('mode') requestedMode?: string,
    @Body('replacementCommand') replacementCommand?: string,
  ) {
    return this.streams.stream(response, {
      eventPrefix: 'consumer-finance.import',
      persistLifecycleLogs: false,
      action: async (onProgress, signal) => {
        const document = readFinanceImportUpload(
          file,
          requestedMode,
          replacementCommand,
        );
        return this.imports.import(
          request.financeConsumerSession.profileId,
          document,
          onProgress,
          signal,
          file?.originalname,
          replacementCommand,
        );
      },
    });
  }

  /** Answers at once; the import goes on without the page. */
  @Post('import-runs')
  @HttpCode(202)
  @UseInterceptors(FINANCE_IMPORT_FILE)
  startImport(
    @Req() request: FinanceImportRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('mode') requestedMode?: string,
    @Body('replacementCommand') replacementCommand?: string,
  ): ConsumerFinanceImportRunResponse {
    const document = readFinanceImportUpload(
      file,
      requestedMode,
      replacementCommand,
    );
    const { profileId } = request.financeConsumerSession;
    const fileName = file?.originalname;
    return {
      run: this.runs.start(
        profileId,
        {
          mode:
            (document as { mode?: unknown } | null)?.mode === 'REPLACE'
              ? 'REPLACE'
              : 'ADD',
          fileName: fileName ?? null,
        },
        (onProgress, signal) =>
          this.imports.import(
            profileId,
            document,
            onProgress,
            signal,
            fileName,
            replacementCommand,
          ),
      ),
    };
  }

  @Get('import-runs/current')
  currentImport(
    @Req() request: FinanceImportRequest,
  ): ConsumerFinanceImportRunResponse {
    return { run: this.runs.current(request.financeConsumerSession.profileId) };
  }

  @Post('import-runs/:runId/cancel')
  @HttpCode(200)
  cancelImport(
    @Req() request: FinanceImportRequest,
    @Param('runId') runId: string,
  ): ConsumerFinanceImportRunResponse {
    return {
      run: this.runs.cancel(request.financeConsumerSession.profileId, runId),
    };
  }

  @Get('portability-history')
  history(@Req() request: FinanceImportRequest) {
    return this.imports.history(request.financeConsumerSession.profileId);
  }

  @Post('imports/:importId/rollback')
  rollback(
    @Req() request: FinanceImportRequest,
    @Param('importId') importId: string,
    @Body('confirmation') confirmation?: string,
  ) {
    if (confirmation !== 'ROLLBACK FINANCE IMPORT') {
      throw new BadRequestException('Invalid rollback confirmation');
    }
    assertFinanceReplacementAvailable();
    return this.imports.rollback(
      request.financeConsumerSession.profileId,
      importId,
    );
  }
}
