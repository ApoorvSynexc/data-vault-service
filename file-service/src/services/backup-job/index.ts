import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { docClient } from '../../config';
import { BACKUP_JOB_TABLE } from '../../constant';
import { IBackupJob, IBackupObject } from '../../models';

const getBackupJob = async (backupJobId: string): Promise<IBackupJob | null> => {
  const result = await docClient.send(
    new GetCommand({ TableName: BACKUP_JOB_TABLE, Key: { backupJobId } })
  );
  return (result.Item as IBackupJob) ?? null;
};

// Object fields the file backup is allowed to update.
type UpdatableObjectFields = Partial<
  Pick<
    IBackupObject,
    | 'status'
    | 'fileStatus'
    | 'fileLastS3Key'
    | 'fileLastRecordId'
    | 'fileLastContentBinaryId'
    | 'fileProcessedContentDocument'
  >
>;

interface UpdateBackupJobObjectParams extends UpdatableObjectFields {
  backupJobId: string;
  objectId: string;
}

const updateBackupJobObject = async (params: UpdateBackupJobObjectParams): Promise<void> => {
  const { backupJobId, objectId, ...fields } = params;

  // DynamoDB updates list items by position, so find the object's index first.
  const job = await getBackupJob(backupJobId);
  const objectIndex = job?.object?.findIndex((obj) => obj.id === objectId) ?? -1;
  if (objectIndex === -1) return;

  const expressionParts = ['updatedAt = :updatedAt'];
  const expressionNames: Record<string, string> = { '#object': 'object', '#id': 'id' };
  const expressionValues: Record<string, unknown> = {
    ':updatedAt': new Date().toISOString(),
    ':objectId': objectId,
  };

  // Counters are added to the stored value instead of replacing it.
  const incrementFields = ['fileProcessedContentDocument'];

  Object.entries(fields).forEach(([field, value]) => {
    if (value === undefined) return;

    const path = `#object[${objectIndex}].#${field}`;
    expressionNames[`#${field}`] = field;
    expressionValues[`:${field}`] = value;

    if (incrementFields.includes(field)) {
      // if_not_exists starts the counter at 0 when the field is missing.
      expressionParts.push(`${path} = if_not_exists(${path}, :zero) + :${field}`);
      expressionValues[':zero'] = 0;
    } else {
      expressionParts.push(`${path} = :${field}`);
    }
  });

  try {
    await docClient.send(
      new UpdateCommand({
        TableName: BACKUP_JOB_TABLE,
        Key: { backupJobId },
        UpdateExpression: `SET ${expressionParts.join(', ')}`,
        ExpressionAttributeNames: expressionNames,
        ExpressionAttributeValues: expressionValues,
        ConditionExpression: `attribute_exists(backupJobId) AND #object[${objectIndex}].#id = :objectId`,
      })
    );
  } catch (error: any) {
    // If the job or object doesn't match, silently return instead of throwing.
    if (error.name === 'ConditionalCheckFailedException') {
      return;
    }
    throw error;
  }
};

export { getBackupJob, updateBackupJobObject };
