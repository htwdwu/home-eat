import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

function makeInviteCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const spaceSummary = z.object({
  id: z.number(),
  name: z.string(),
  description: z.string(),
  inviteCode: z.string(),
  createdBy: z.string(),
  memberCount: z.number(),
  dishCount: z.number(),
  createdAt: z.string(),
});

const dishShape = z.object({
  id: z.number(),
  name: z.string(),
  category: z.string(),
  description: z.string(),
  tags: z.string(),
  addedBy: z.string(),
  imageUrl: z.string().nullable(),
  hasImage: z.boolean(),
  voteCount: z.number(),
  votedBy: z.array(z.string()),
  createdAt: z.string(),
});

const memberShape = z.object({
  id: z.number(),
  name: z.string(),
  createdAt: z.string(),
});

const reminderShape = z.object({
  id: z.number(),
  label: z.string(),
  meal: z.string(),
  time: z.string(),
  days: z.array(z.number()),
  enabled: z.boolean(),
  note: z.string(),
});

const pickShape = z.object({
  id: z.number(),
  dishId: z.number().nullable(),
  dishName: z.string(),
  meal: z.string(),
  pickedBy: z.string(),
  createdAt: z.string(),
});

async function loadSpaceDetail(ctx: Ctx, spaceId: number) {
  const db = ctx.db<typeof schema>();
  const spaceRows = await db
    .select()
    .from(schema.spaces)
    .where(eq(schema.spaces.id, spaceId))
    .limit(1);
  const space = spaceRows[0];
  if (!space) throw new Error("找不到这个空间，可能已被删除。");

  const memberRows = await db
    .select()
    .from(schema.members)
    .where(eq(schema.members.spaceId, spaceId))
    .orderBy(asc(schema.members.id));
  const dishRows = await db
    .select()
    .from(schema.dishes)
    .where(eq(schema.dishes.spaceId, spaceId))
    .orderBy(desc(schema.dishes.id));
  const reminderRows = await db
    .select()
    .from(schema.reminders)
    .where(eq(schema.reminders.spaceId, spaceId))
    .orderBy(asc(schema.reminders.time));
  const pickRows = await db
    .select()
    .from(schema.picks)
    .where(eq(schema.picks.spaceId, spaceId))
    .orderBy(desc(schema.picks.id))
    .limit(30);

  const dishIds = dishRows.map((d) => d.id);
  const allVotes =
    dishIds.length > 0
      ? await db.select().from(schema.votes)
      : [];
  const votesByDish = new Map<number, string[]>();
  for (const v of allVotes) {
    if (!dishIds.includes(v.dishId)) continue;
    const list = votesByDish.get(v.dishId) ?? [];
    list.push(v.memberName);
    votesByDish.set(v.dishId, list);
  }

  const dishes = await Promise.all(
    dishRows.map(async (d) => ({
      id: d.id,
      name: d.name,
      category: d.category,
      description: d.description,
      tags: d.tags,
      addedBy: d.addedBy,
      imageUrl: d.imageBlobKey ? await ctx.blobs.getUrl(d.imageBlobKey) : null,
      hasImage: d.imageBlobKey != null,
      voteCount: (votesByDish.get(d.id) ?? []).length,
      votedBy: votesByDish.get(d.id) ?? [],
      createdAt: d.createdAt.toISOString(),
    })),
  );

  return {
    space: {
      id: space.id,
      name: space.name,
      description: space.description,
      inviteCode: space.inviteCode,
      createdBy: space.createdBy,
      memberCount: memberRows.length,
      dishCount: dishRows.length,
      createdAt: space.createdAt.toISOString(),
    },
    members: memberRows.map((m) => ({
      id: m.id,
      name: m.name,
      createdAt: m.createdAt.toISOString(),
    })),
    dishes,
    reminders: reminderRows.map((r) => ({
      id: r.id,
      label: r.label,
      meal: r.meal,
      time: r.time,
      days: r.days
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
      enabled: r.enabled === 1,
      note: r.note,
    })),
    picks: pickRows.map((p) => ({
      id: p.id,
      dishId: p.dishId,
      dishName: p.dishName,
      meal: p.meal,
      pickedBy: p.pickedBy,
      createdAt: p.createdAt.toISOString(),
    })),
  };
}

const spaceDetailResponse = z.object({
  space: spaceSummary,
  members: z.array(memberShape),
  dishes: z.array(dishShape),
  reminders: z.array(reminderShape),
  picks: z.array(pickShape),
});

export const Actions = {
  listSpaces: defineAction({
    description: "Lists all shared meal spaces with member and dish counts.",
    request: z.object({}),
    response: z.object({ spaces: z.array(spaceSummary) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.spaces)
        .orderBy(desc(schema.spaces.id));
      const allMembers = await db.select().from(schema.members);
      const allDishes = await db.select().from(schema.dishes);
      return {
        spaces: rows.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          inviteCode: s.inviteCode,
          createdBy: s.createdBy,
          memberCount: allMembers.filter((m) => m.spaceId === s.id).length,
          dishCount: allDishes.filter((d) => d.spaceId === s.id).length,
          createdAt: s.createdAt.toISOString(),
        })),
      };
    },
  }),

  createSpace: defineAction({
    description: "Creates a new shared meal space and adds the creator as its first member.",
    request: z.object({
      name: z.string().trim().min(1, "请填写空间名称").max(40),
      description: z.string().trim().max(120).default(""),
      creatorName: z.string().trim().min(1, "请填写你的名字").max(20),
    }),
    response: z.object({ id: z.number(), inviteCode: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inviteCode = makeInviteCode();
      const inserted = await db
        .insert(schema.spaces)
        .values({
          name: args.name,
          description: args.description,
          inviteCode,
          createdBy: args.creatorName,
        })
        .returning({ id: schema.spaces.id });
      const row = inserted[0];
      if (!row) throw new Error("创建空间失败，请重试。");
      await db.insert(schema.members).values({
        spaceId: row.id,
        name: args.creatorName,
      });
      ctx.invalidateQueries();
      return { id: row.id, inviteCode };
    },
  }),

  joinSpace: defineAction({
    description: "Joins an existing space by its invite code, adding the member name if new.",
    request: z.object({
      inviteCode: z.string().trim().min(1, "请填写邀请码").max(12),
      memberName: z.string().trim().min(1, "请填写你的名字").max(20),
    }),
    response: z.object({ spaceId: z.number(), spaceName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.spaces);
      const space = rows.find(
        (s) => s.inviteCode.toUpperCase() === args.inviteCode.toUpperCase(),
      );
      if (!space) throw new Error("邀请码不对，找不到这个空间，请核对后再试。");
      const memberRows = await db
        .select()
        .from(schema.members)
        .where(eq(schema.members.spaceId, space.id));
      if (!memberRows.some((m) => m.name === args.memberName)) {
        await db.insert(schema.members).values({
          spaceId: space.id,
          name: args.memberName,
        });
      }
      ctx.invalidateQueries();
      return { spaceId: space.id, spaceName: space.name };
    },
  }),

  getSpace: defineAction({
    description: "Loads one space with its members, dishes, votes, reminders, and pick history.",
    request: z.object({ spaceId: z.number().int().positive() }),
    response: spaceDetailResponse,
    async handler(ctx, args): Promise<z.infer<typeof spaceDetailResponse>> {
      return loadSpaceDetail(ctx, args.spaceId);
    },
  }),

  addMember: defineAction({
    description: "Adds a member display name to a space.",
    request: z.object({
      spaceId: z.number().int().positive(),
      name: z.string().trim().min(1, "请填写成员名字").max(20),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.members)
        .where(eq(schema.members.spaceId, args.spaceId));
      if (existing.some((m) => m.name === args.name)) {
        throw new Error("这个名字已经在成员列表里了。");
      }
      await db.insert(schema.members).values({
        spaceId: args.spaceId,
        name: args.name,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  removeMember: defineAction({
    description: "Removes a member from a space.",
    request: z.object({ memberId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.members)
        .where(eq(schema.members.id, args.memberId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addDish: defineAction({
    description: "Adds a dish to a space's menu, optionally storing an uploaded real photo of the dish.",
    request: z.object({
      spaceId: z.number().int().positive(),
      name: z.string().trim().min(1, "请填写菜名").max(40),
      category: z.string().trim().min(1).max(20).default("家常菜"),
      description: z.string().trim().max(200).default(""),
      tags: z.string().trim().max(60).default(""),
      addedBy: z.string().trim().min(1, "请选择上传人").max(20),
      image: z
        .object({ dataBase64: z.string(), mimeType: z.string() })
        .nullable()
        .default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let imageBlobKey: string | null = null;
      if (args.image) {
        const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
        if (!allowed.includes(args.image.mimeType)) {
          throw new Error("图片格式不支持，请上传 JPG、PNG、WebP 或 GIF 图片。");
        }
        const bytes = decodeBase64(args.image.dataBase64);
        if (bytes.length > 8 * 1024 * 1024) {
          throw new Error("图片太大了，请换一张 8MB 以内的照片。");
        }
        imageBlobKey = `dish-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
        await ctx.blobs.put(imageBlobKey, bytes, {
          contentType: args.image.mimeType,
        });
      }
      const inserted = await db
        .insert(schema.dishes)
        .values({
          spaceId: args.spaceId,
          name: args.name,
          category: args.category,
          description: args.description,
          tags: args.tags,
          addedBy: args.addedBy,
          imageBlobKey,
        })
        .returning({ id: schema.dishes.id });
      const row = inserted[0];
      if (!row) throw new Error("添加菜品失败，请重试。");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateDish: defineAction({
    description: "Edits a dish's name, category, description, or tags, and can replace or remove its photo.",
    request: z.object({
      dishId: z.number().int().positive(),
      name: z.string().trim().min(1, "请填写菜名").max(40),
      category: z.string().trim().min(1).max(20),
      description: z.string().trim().max(200).default(""),
      tags: z.string().trim().max(60).default(""),
      removeImage: z.boolean().default(false),
      image: z
        .object({ dataBase64: z.string(), mimeType: z.string() })
        .nullable()
        .default(null),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.dishId))
        .limit(1);
      const dish = rows[0];
      if (!dish) throw new Error("找不到这道菜。");
      let imageBlobKey = dish.imageBlobKey;
      if (args.image) {
        const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
        if (!allowed.includes(args.image.mimeType)) {
          throw new Error("图片格式不支持，请上传 JPG、PNG、WebP 或 GIF 图片。");
        }
        const bytes = decodeBase64(args.image.dataBase64);
        if (bytes.length > 8 * 1024 * 1024) {
          throw new Error("图片太大了，请换一张 8MB 以内的照片。");
        }
        const key = `dish-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
        await ctx.blobs.put(key, bytes, { contentType: args.image.mimeType });
        if (imageBlobKey) await ctx.blobs.delete(imageBlobKey);
        imageBlobKey = key;
      } else if (args.removeImage && imageBlobKey) {
        await ctx.blobs.delete(imageBlobKey);
        imageBlobKey = null;
      }
      await db
        .update(schema.dishes)
        .set({
          name: args.name,
          category: args.category,
          description: args.description,
          tags: args.tags,
          imageBlobKey,
        })
        .where(eq(schema.dishes.id, args.dishId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteDish: defineAction({
    description: "Deletes a dish and its photo and votes from a space's menu.",
    request: z.object({ dishId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.dishId))
        .limit(1);
      const dish = rows[0];
      if (dish?.imageBlobKey) await ctx.blobs.delete(dish.imageBlobKey);
      await db.delete(schema.votes).where(eq(schema.votes.dishId, args.dishId));
      await db
        .delete(schema.dishes)
        .where(eq(schema.dishes.id, args.dishId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleVote: defineAction({
    description: "Toggles one member's want-to-eat vote on a dish.",
    request: z.object({
      dishId: z.number().int().positive(),
      memberName: z.string().trim().min(1, "请先选择你是谁").max(20),
    }),
    response: z.object({ voted: z.boolean(), voteCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.votes)
        .where(eq(schema.votes.dishId, args.dishId));
      const mine = rows.find((v) => v.memberName === args.memberName);
      let voted: boolean;
      if (mine) {
        await db.delete(schema.votes).where(eq(schema.votes.id, mine.id));
        voted = false;
      } else {
        await db.insert(schema.votes).values({
          dishId: args.dishId,
          memberName: args.memberName,
        });
        voted = true;
      }
      const after = await db
        .select()
        .from(schema.votes)
        .where(eq(schema.votes.dishId, args.dishId));
      ctx.invalidateQueries();
      return { voted, voteCount: after.length };
    },
  }),

  pickDish: defineAction({
    description: "Randomly picks one dish from a space's menu (optionally within a category), weighted slightly by votes, and records the pick.",
    request: z.object({
      spaceId: z.number().int().positive(),
      category: z.string().trim().max(20).default(""),
      meal: z.string().trim().max(10).default(""),
      pickedBy: z.string().trim().max(20).default(""),
    }),
    response: z.object({
      dish: dishShape.nullable(),
      message: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const detail = await loadSpaceDetail(ctx, args.spaceId);
      const pool = args.category
        ? detail.dishes.filter((d) => d.category === args.category)
        : detail.dishes;
      if (pool.length === 0) {
        return {
          dish: null,
          message: args.category
            ? `「${args.category}」里还没有菜，先添加几道吧。`
            : "菜单还是空的，先添加几道菜再来选。",
        };
      }
      // Weight: 1 base + 1 per vote, so group favorites surface more often
      // without ever excluding a dish entirely.
      const weights = pool.map((d) => 1 + d.voteCount);
      const total = weights.reduce((a, b) => a + b, 0);
      let r = Math.random() * total;
      let chosen = pool[0] ?? null;
      for (let i = 0; i < pool.length; i++) {
        r -= weights[i] ?? 1;
        if (r <= 0) {
          chosen = pool[i] ?? chosen;
          break;
        }
      }
      if (!chosen) {
        return { dish: null, message: "没选出来，再试一次。" };
      }
      await db.insert(schema.picks).values({
        spaceId: args.spaceId,
        dishId: chosen.id,
        dishName: chosen.name,
        meal: args.meal,
        pickedBy: args.pickedBy,
      });
      ctx.invalidateQueries();
      return { dish: chosen, message: `就吃「${chosen.name}」！` };
    },
  }),

  addReminder: defineAction({
    description: "Adds a custom timed meal reminder to a space with a time, repeat weekdays, and label.",
    request: z.object({
      spaceId: z.number().int().positive(),
      label: z.string().trim().min(1, "请填写提醒名称").max(40),
      meal: z.string().trim().min(1).max(10).default("晚餐"),
      time: z
        .string()
        .regex(/^\d{2}:\d{2}$/, "时间格式应为 HH:MM"),
      days: z.array(z.number().int().min(0).max(6)).min(1, "至少选择一天"),
      note: z.string().trim().max(120).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.reminders)
        .values({
          spaceId: args.spaceId,
          label: args.label,
          meal: args.meal,
          time: args.time,
          days: [...new Set(args.days)].sort((a, b) => a - b).join(","),
          note: args.note,
          enabled: 1,
        })
        .returning({ id: schema.reminders.id });
      const row = inserted[0];
      if (!row) throw new Error("添加提醒失败，请重试。");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  setReminderEnabled: defineAction({
    description: "Enables or disables a meal reminder.",
    request: z.object({
      reminderId: z.number().int().positive(),
      enabled: z.boolean(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.reminders)
        .set({ enabled: args.enabled ? 1 : 0 })
        .where(eq(schema.reminders.id, args.reminderId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteReminder: defineAction({
    description: "Deletes a meal reminder from a space.",
    request: z.object({ reminderId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.reminders)
        .where(eq(schema.reminders.id, args.reminderId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteSpace: defineAction({
    description: "Deletes a space together with its members, dishes, photos, votes, reminders, and pick history.",
    request: z.object({ spaceId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const dishRows = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.spaceId, args.spaceId));
      for (const d of dishRows) {
        if (d.imageBlobKey) await ctx.blobs.delete(d.imageBlobKey);
        await db.delete(schema.votes).where(eq(schema.votes.dishId, d.id));
      }
      await db.delete(schema.dishes).where(eq(schema.dishes.spaceId, args.spaceId));
      await db.delete(schema.members).where(eq(schema.members.spaceId, args.spaceId));
      await db.delete(schema.reminders).where(eq(schema.reminders.spaceId, args.spaceId));
      await db.delete(schema.picks).where(eq(schema.picks.spaceId, args.spaceId));
      await db.delete(schema.spaces).where(eq(schema.spaces.id, args.spaceId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
