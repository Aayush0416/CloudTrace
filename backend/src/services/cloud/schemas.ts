import { z } from "zod";

export const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;

/** Body of POST /connections and /connections/test. AWS is the only provider. */
export const connectionInput = z
  .object({
    provider: z.literal("aws"),
    name: z.string().trim().min(1, "Give the connection a name").max(80),
    config: z.object({
      authType: z.enum(["role", "keys"]),
      roleArn: z.string().regex(/^arn:aws(-cn|-us-gov)?:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/, "Enter a role ARN like arn:aws:iam::123456789012:role/CloudTraceReadOnly").optional(),
      externalId: z.string().regex(/^[\w+=,.@:/-]{8,128}$/, "The external id must be 8-128 characters").optional(),
      regions: z.array(z.string().regex(AWS_REGION, "Not a valid AWS region")).min(1, "Choose at least one region").max(8, "At most 8 regions per connection"),
    }),
    secret: z
      .object({
        accessKeyId: z.string().regex(/^(AKIA|ASIA)[A-Z0-9]{16}$/, "Not a valid access key id"),
        secretAccessKey: z.string().min(30).max(100),
        sessionToken: z.string().max(4096).optional(),
      })
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.config.authType === "role" && (!v.config.roleArn || !v.config.externalId))
      ctx.addIssue({ code: "custom", path: ["config", "roleArn"], message: "A role connection needs the role ARN and external id" });
    if (v.config.authType === "keys" && !v.secret)
      ctx.addIssue({ code: "custom", path: ["secret", "accessKeyId"], message: "Enter the access key id and secret" });
  });
export type ConnectionInput = z.infer<typeof connectionInput>;
export const PROVIDERS = ["aws"] as const;
