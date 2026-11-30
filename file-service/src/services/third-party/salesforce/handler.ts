import { downloadFromS3, listS3Objects } from '../s3';
import { ICrmFilesHandler } from '../types';
import { parseCsvStream } from '../../../utils/csv';
import { buildS3KeyPrefix } from '../../../utils/helper';
import { updateBackupFiles } from './backup';
import { updateBackupJobObject } from '../../backup-job';
import { JOB_OBJECT_FILE_STATUS } from '../../../constant';

export const salesforceHandler: ICrmFilesHandler = {
  backupFiles: async ({ job, backupConfig, source, destination }) => {
    const { backupJobId } = job;

    for (const object of job.object ?? []) {
      if (!object.completedRecordCount) continue;

      const prefix = buildS3KeyPrefix({
        crmId: job.crmId || '',
        crmName: source.crmName,
        backupConfigId: backupConfig.backupConfigId,
        backupJobId,
        objectName: object.name,
        type: 'backup',
        operation: 'inserts',
      });

      await updateBackupJobObject({ backupJobId: job.backupJobId, objectId: object.id, fileStatus: JOB_OBJECT_FILE_STATUS.recordInProgress });
      let cursor: string | undefined;
      do {
        const page = await listS3Objects(destination, prefix, 1000, cursor);

        let rows: Record<string, string>[] = [];
        for (const key of page.keys) {
          const fileStream = await downloadFromS3(destination, key);

          await updateBackupJobObject({ backupJobId: job.backupJobId, objectId: object.id, fileStatus: JOB_OBJECT_FILE_STATUS.recordInFetched, fileLastS3Key: key });
          for await (const row of parseCsvStream(fileStream)) {

            if (['001dN0000166firQAA', '001dN0000166fm4QAA'].includes(row.Id)) {
              rows.push(row);
            }

            if (rows.length >= 2) {
              await updateBackupJobObject({ backupJobId: job.backupJobId, objectId: object.id, fileStatus: JOB_OBJECT_FILE_STATUS.contentLinkInProgress, fileLastRecordId: row.Id });
              await updateBackupFiles({ job, backupConfig, source, destination, object, rows });
              rows = [];
            }
          }
        }

        cursor = page.nextCursor;
      } while (cursor);
    }
  },
};
