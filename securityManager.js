
const { EmbedBuilder, AuditLogEvent, PermissionFlagsBits } = require('discord.js');
const AcknowledgementService = require('./acknowledgementService');

class SecurityManager {
    constructor(client) {
        this.client = client;
        this.BOT_OWNER_ID = process.env.BOT_OWNER_ID || '1327564898460242015';
        this.ackService = new AcknowledgementService();
        
        // Security settings per guild
        this.securitySettings = new Map(); // guildId -> settings
        
        // Violation tracking
        this.violationTracking = new Map(); // userId -> { count, violations: [] }
        
        // Whitelist for trusted users (won't trigger anti-nuke)
        this.whitelistedUsers = new Map(); // guildId -> Set of userIds
    }

    // Initialize security settings for a guild
    initializeGuild(guildId) {
        if (!this.securitySettings.has(guildId)) {
            this.securitySettings.set(guildId, {
                enabled: false,
                antiRoleCreate: false,
                antiRoleDelete: false,
                antiRoleUpdate: false,
                antiRolePermissionUpdate: false,
                antiRoleReorder: false,
                antiChannelCreate: false,
                antiChannelDelete: false,
                antiChannelUpdate: false,
                antiChannelPermissionUpdate: false,
                antiChannelReorder: false,
                antiChannelNameModification: false,
                antiBan: false,
                antiKick: false,
                antiWebhook: false,
                antiBot: false,
                antiServer: false,
                antiEmojiDelete: false,
                antiEmojiCreate: false,
                antiEmojiUpdate: false,
                antiMemberRoleUpdate: false,
                logChannel: '1410019894568681617',
                maxViolations: 3,
                punishmentType: 'ban', // ban, kick, or quarantine
                quarantineDuration: 120 // 2 hours
            });
        }
        return this.securitySettings.get(guildId);
    }

    // Check if user is authorized
    isAuthorized(message) {
        const isBotOwner = message.author.id === this.BOT_OWNER_ID;
        const isServerOwner = message.author.id === message.guild.ownerId;
        const isInOwnerChannel = message.channel.id === '1410011813398974626';
        
        return isBotOwner || (isServerOwner && isInOwnerChannel);
    }

    // Check if user is whitelisted or immune
    isImmune(userId, guildId) {
        // Bot owner, server owner, and whitelisted bots are always immune
        const guild = this.client.guilds.cache.get(guildId);
        if (!guild) return false;
        
        const isBotOwner = userId === this.BOT_OWNER_ID;
        const isServerOwner = userId === guild.ownerId;
        const isBot = userId === this.client.user.id;
        
        // Check if user is a bot member and check if they're whitelisted
        const member = guild.members.cache.get(userId);
        const isWhitelistedBot = member && member.user.bot && global.WHITELISTED_BOTS && global.WHITELISTED_BOTS.has(userId);
        
        // Check whitelist
        const whitelist = this.whitelistedUsers.get(guildId);
        const isWhitelisted = whitelist && whitelist.has(userId);
        
        return isBotOwner || isServerOwner || isBot || isWhitelisted || isWhitelistedBot;
    }

    // Send security log
    async sendSecurityLog(guild, embed) {
        try {
            const settings = this.initializeGuild(guild.id);
            const logsChannel = guild.channels.cache.get(settings.logChannel);
            
            if (logsChannel) {
                await logsChannel.send({ embeds: [embed] });
            }
        } catch (error) {
            console.error('Error sending security log:', error);
        }
    }

    createLogEmbed(executor, message) {
        const imageURL = 'https://cdn.discordapp.com/attachments/1438520973300338871/1439502581876396103/e1ab3df2-ecb1-4575-8cdb-9faffa77fd29_removalai_preview.png?ex=691ac0c0&is=69196f40&hm=d503106f121b7cb2cc588c9338b8aa9934532aabe4c4814cb56137b27971e3d6&';
        const description = `**Time:** <t:${Math.floor(Date.now() / 1000)}:T>\n**Executed by:** <@${executor.id}>\n${message}`;
        
        return new EmbedBuilder()
            .setColor('#C8A2C8')
            .setDescription(description)
            .setThumbnail(imageURL);
    }

    // Track violation
    async trackViolation(guild, user, violationType) {
        const userId = user.id;
        const guildId = guild.id;
        const settings = this.initializeGuild(guildId);
        
        let userViolations = this.violationTracking.get(userId) || { count: 0, violations: [] };
        userViolations.count++;
        userViolations.violations.push({
            type: violationType,
            timestamp: Date.now(),
            guildId: guildId
        });
        
        this.violationTracking.set(userId, userViolations);
        
        // Check if max violations reached
        if (userViolations.count >= settings.maxViolations) {
            await this.punishViolator(guild, user, violationType, userViolations.count);
        }
        
        return userViolations.count;
    }

    // Punish violator based on settings
    async punishViolator(guild, user, violationType, violationCount) {
        const settings = this.initializeGuild(guild.id);
        
        try {
            const member = await guild.members.fetch(user.id).catch(() => null);
            
            if (!member) {
                console.log(`User ${user.username} not in server, cannot punish`);
                return;
            }
            
            const reason = `Anti-Nuke: ${violationCount} security violations - Last: ${violationType}`;
            
            switch (settings.punishmentType) {
                case 'ban':
                    await guild.bans.create(user.id, { reason });
                    break;
                    
                case 'kick':
                    if (member.kickable) {
                        await member.kick(reason);
                    }
                    break;
                    
                case 'quarantine':
                    // Use existing quarantine system if available
                    const QUARANTINE_ROLE_ID = '1404869933430738974';
                    const quarantineRole = guild.roles.cache.get(QUARANTINE_ROLE_ID);
                    if (quarantineRole) {
                        await member.roles.set([quarantineRole.id], reason);
                    }
                    break;
            }
            
            // Send punishment notification
            const punishEmbed = this.createLogEmbed(user, `Anti-Nuke Violation - User Punished\n**Violation Type:** ${violationType}\n**Violation Count:** ${violationCount}\n**Punishment:** ${settings.punishmentType.toUpperCase()}\n**Status:** ✅ THREAT NEUTRALIZED`);
            
            await this.sendSecurityLog(guild, punishEmbed);
            
        } catch (error) {
            console.error('Error punishing violator:', error);
        }
    }

    // Monitor role creation
    async monitorRoleCreate(role) {
        const settings = this.initializeGuild(role.guild.id);
        if (!settings.enabled || !settings.antiRoleCreate) return;
        
        try {
            const auditLogs = await role.guild.fetchAuditLogs({
                type: AuditLogEvent.RoleCreate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, role.guild.id)) return;
            
            // Delete the role
            await role.delete('Anti-Nuke: Unauthorized role creation');
            
            // Track violation
            const violationCount = await this.trackViolation(role.guild, logEntry.executor, 'ROLE_CREATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Role Creation Blocked')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '🎭 Role Name', value: role.name, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(role.guild, embed);
            
        } catch (error) {
            console.error('Error in role create monitor:', error);
        }
    }

    // Monitor role deletion
    async monitorRoleDelete(role) {
        const settings = this.initializeGuild(role.guild.id);
        if (!settings.enabled || !settings.antiRoleDelete) return;
        
        try {
            const auditLogs = await role.guild.fetchAuditLogs({
                type: AuditLogEvent.RoleDelete,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, role.guild.id)) return;
            
            // Recreate the role
            await role.guild.roles.create({
                name: role.name,
                color: role.color,
                permissions: role.permissions,
                position: role.position,
                hoist: role.hoist,
                mentionable: role.mentionable,
                reason: 'Anti-Nuke: Restoring deleted role'
            });
            
            const violationCount = await this.trackViolation(role.guild, logEntry.executor, 'ROLE_DELETE');
            
            const embed = this.createLogEmbed(logEntry.executor, `Anti-Nuke: Role Deletion Blocked & Restored\n**Role Name:** ${role.name}\n**Violations:** ${violationCount}/${settings.maxViolations}`);
            
            await this.sendSecurityLog(role.guild, embed);
            
        } catch (error) {
            console.error('Error in role delete monitor:', error);
        }
    }

    // Monitor role updates
    async monitorRoleUpdate(oldRole, newRole) {
        const settings = this.initializeGuild(newRole.guild.id);
        if (!settings.enabled) return;

        // Check if this is a backup admin role being modified
        if (settings.backupAdminRoles && settings.backupAdminRoles.includes(newRole.id)) {
            try {
                const auditLogs = await newRole.guild.fetchAuditLogs({
                    type: AuditLogEvent.RoleUpdate,
                    limit: 1
                });
                
                const logEntry = auditLogs.entries.first();
                if (!logEntry || !logEntry.executor) return;
                
                // Don't process if executor is immune (bot owner, server owner, bot itself)
                if (this.isImmune(logEntry.executor.id, newRole.guild.id)) return;

                // Check if Administrator permission was removed
                const oldAdmin = oldRole.permissions.has(PermissionFlagsBits.Administrator);
                const newAdmin = newRole.permissions.has(PermissionFlagsBits.Administrator);

                if (oldAdmin && !newAdmin) {
                    console.log(`🚨 CRITICAL: User ${logEntry.executor.username} attempted to remove Admin from backup role ${newRole.name}`);
                    
                    try {
                        // Re-enable Administrator permission immediately
                        await newRole.edit({
                            permissions: oldRole.permissions,
                            reason: 'Anti-Nuke: Restoring Administrator permission to backup role'
                        });
                        console.log(`✅ Admin permission restored to role ${newRole.name}`);
                    } catch (restoreError) {
                        console.error('Error restoring admin permission:', restoreError);
                    }

                    try {
                        // Ban the violator using backup admin power
                        await newRole.guild.bans.create(logEntry.executor.id, {
                            reason: `Anti-Nuke: Attempted to remove Administrator permission from backup role ${newRole.name}`
                        });
                        console.log(`✅ User ${logEntry.executor.username} has been banned for attempting to remove admin`);
                    } catch (banError) {
                        console.error('Error banning user:', banError);
                    }

                    // Send detailed violation log
                    const imageURL = 'https://cdn.discordapp.com/attachments/1438520973300338871/1448547405271142481/Gemini_Generated_Image_ws15xkws15xkws15.png?ex=693ba866&is=693a56e6&hm=9af2ef7bc5c8a2fc72f1b83920a7fccaae3c70d384b5a9faa50ac9c1fc6a6c6e&';
                    const embed = new EmbedBuilder()
                        .setColor('#000000')
                        .setDescription(`**Time:** <t:${Math.floor(Date.now() / 1000)}:T>\n**Executed by:** <@${logEntry.executor.id}>\n\nCRITICAL SECURITY BREACH - ADMIN REMOVAL ATTEMPT\nUser attempted to remove Administrator permission from backup admin role\n\n**Violator:** ${logEntry.executor.username} (${logEntry.executor.id})\n**Role Targeted:** ${newRole.name}\n**Action Taken:** USER BANNED\nAdmin Restored`)
                        .setThumbnail(imageURL)
                        .setTimestamp();
                    
                    await this.sendSecurityLog(newRole.guild, embed);
                    return; // Exit to prevent further processing
                }
            } catch (error) {
                console.error('Error in backup role monitor:', error);
            }
        }

        if (!settings.antiRoleUpdate) return;
        
        try {
            const auditLogs = await newRole.guild.fetchAuditLogs({
                type: AuditLogEvent.RoleUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newRole.guild.id)) return;
            
            // Revert role changes
            await newRole.edit({
                name: oldRole.name,
                color: oldRole.color,
                permissions: oldRole.permissions,
                hoist: oldRole.hoist,
                mentionable: oldRole.mentionable,
                reason: 'Anti-Nuke: Reverting unauthorized role update'
            });
            
            const violationCount = await this.trackViolation(newRole.guild, logEntry.executor, 'ROLE_UPDATE');
            
            const embed = this.createLogEmbed(logEntry.executor, `Anti-Nuke: Role Update Blocked & Reverted\n**Role:** ${newRole.toString()}\n**Violations:** ${violationCount}/${settings.maxViolations}`);
            
            await this.sendSecurityLog(newRole.guild, embed);
            
        } catch (error) {
            console.error('Error in role update monitor:', error);
        }
    }

    // Monitor channel creation
    async monitorChannelCreate(channel) {
        if (!channel.guild) return;
        
        const settings = this.initializeGuild(channel.guild.id);
        if (!settings.enabled || !settings.antiChannelCreate) return;
        
        try {
            const auditLogs = await channel.guild.fetchAuditLogs({
                type: AuditLogEvent.ChannelCreate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, channel.guild.id)) return;
            
            await channel.delete('Anti-Nuke: Unauthorized channel creation');
            
            const violationCount = await this.trackViolation(channel.guild, logEntry.executor, 'CHANNEL_CREATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Channel Creation Blocked')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '📺 Channel', value: channel.name, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(channel.guild, embed);
            
        } catch (error) {
            console.error('Error in channel create monitor:', error);
        }
    }

    // Monitor channel deletion
    async monitorChannelDelete(channel) {
        if (!channel.guild) return;
        
        const settings = this.initializeGuild(channel.guild.id);
        if (!settings.enabled || !settings.antiChannelDelete) return;
        
        try {
            const auditLogs = await channel.guild.fetchAuditLogs({
                type: AuditLogEvent.ChannelDelete,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, channel.guild.id)) return;
            
            // Recreate channel
            const recreated = await channel.guild.channels.create({
                name: channel.name,
                type: channel.type,
                parent: channel.parent,
                position: channel.position,
                topic: channel.topic,
                nsfw: channel.nsfw,
                bitrate: channel.bitrate,
                userLimit: channel.userLimit,
                rateLimitPerUser: channel.rateLimitPerUser,
                reason: 'Anti-Nuke: Restoring deleted channel'
            });
            
            const violationCount = await this.trackViolation(channel.guild, logEntry.executor, 'CHANNEL_DELETE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Channel Deletion Blocked & Restored')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '📺 Channel', value: channel.name, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(channel.guild, embed);
            
        } catch (error) {
            console.error('Error in channel delete monitor:', error);
        }
    }

    // Monitor channel updates
    async monitorChannelUpdate(oldChannel, newChannel) {
        if (!newChannel.guild) return;
        
        const settings = this.initializeGuild(newChannel.guild.id);
        if (!settings.enabled || !settings.antiChannelUpdate) return;
        
        try {
            const auditLogs = await newChannel.guild.fetchAuditLogs({
                type: AuditLogEvent.ChannelUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newChannel.guild.id)) return;
            
            // Revert channel changes
            await newChannel.edit({
                name: oldChannel.name,
                topic: oldChannel.topic,
                nsfw: oldChannel.nsfw,
                bitrate: oldChannel.bitrate,
                userLimit: oldChannel.userLimit,
                rateLimitPerUser: oldChannel.rateLimitPerUser,
                reason: 'Anti-Nuke: Reverting unauthorized channel update'
            });
            
            const violationCount = await this.trackViolation(newChannel.guild, logEntry.executor, 'CHANNEL_UPDATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Channel Update Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '📺 Channel', value: newChannel.toString(), inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newChannel.guild, embed);
            
        } catch (error) {
            console.error('Error in channel update monitor:', error);
        }
    }

    // Monitor bans
    async monitorBan(ban) {
        const settings = this.initializeGuild(ban.guild.id);
        if (!settings.enabled || !settings.antiBan) return;
        
        try {
            const auditLogs = await ban.guild.fetchAuditLogs({
                type: AuditLogEvent.MemberBanAdd,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, ban.guild.id)) return;
            
            // Unban the user
            await ban.guild.bans.remove(ban.user.id, 'Anti-Nuke: Reverting unauthorized ban');
            
            const violationCount = await this.trackViolation(ban.guild, logEntry.executor, 'MEMBER_BAN');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Ban Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '🎯 Banned User', value: `${ban.user.username}`, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(ban.guild, embed);
            
        } catch (error) {
            console.error('Error in ban monitor:', error);
        }
    }

    // Monitor kicks
    async monitorKick(member) {
        const settings = this.initializeGuild(member.guild.id);
        if (!settings.enabled || !settings.antiKick) return;
        
        try {
            const auditLogs = await member.guild.fetchAuditLogs({
                type: AuditLogEvent.MemberKick,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, member.guild.id)) return;
            
            const violationCount = await this.trackViolation(member.guild, logEntry.executor, 'MEMBER_KICK');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Kick Detected')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '🎯 Kicked User', value: `${member.user.username}`, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(member.guild, embed);
            
        } catch (error) {
            console.error('Error in kick monitor:', error);
        }
    }

    // Monitor webhooks
    async monitorWebhookUpdate(channel) {
        if (!channel.guild) return;
        
        const settings = this.initializeGuild(channel.guild.id);
        if (!settings.enabled || !settings.antiWebhook) return;
        
        try {
            const auditLogs = await channel.guild.fetchAuditLogs({
                type: AuditLogEvent.WebhookCreate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, channel.guild.id)) return;
            
            // Delete all webhooks in channel
            const webhooks = await channel.fetchWebhooks();
            for (const webhook of webhooks.values()) {
                await webhook.delete('Anti-Nuke: Unauthorized webhook creation');
            }
            
            const violationCount = await this.trackViolation(channel.guild, logEntry.executor, 'WEBHOOK_CREATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Webhook Creation Blocked')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '📺 Channel', value: channel.toString(), inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(channel.guild, embed);
            
        } catch (error) {
            console.error('Error in webhook monitor:', error);
        }
    }

    // Monitor bot additions
    async monitorBotAdd(member) {
        if (!member.user.bot) return;
        
        const settings = this.initializeGuild(member.guild.id);
        if (!settings.enabled || !settings.antiBot) return;
        
        try {
            const auditLogs = await member.guild.fetchAuditLogs({
                type: AuditLogEvent.BotAdd,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, member.guild.id)) return;
            
            // Kick the bot
            await member.kick('Anti-Nuke: Unauthorized bot addition');
            
            const violationCount = await this.trackViolation(member.guild, logEntry.executor, 'BOT_ADD');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Bot Addition Blocked')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '🤖 Bot', value: `${member.user.username}`, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(member.guild, embed);
            
        } catch (error) {
            console.error('Error in bot add monitor:', error);
        }
    }

    // Monitor emoji deletion
    async monitorEmojiDelete(emoji) {
        const settings = this.initializeGuild(emoji.guild.id);
        if (!settings.enabled || !settings.antiEmojiDelete) return;
        
        try {
            const auditLogs = await emoji.guild.fetchAuditLogs({
                type: AuditLogEvent.EmojiDelete,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, emoji.guild.id)) return;
            
            const violationCount = await this.trackViolation(emoji.guild, logEntry.executor, 'EMOJI_DELETE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Emoji Deletion Detected')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '😀 Emoji', value: emoji.name, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(emoji.guild, embed);
            
        } catch (error) {
            console.error('Error in emoji delete monitor:', error);
        }
    }

    // Monitor emoji creation
    async monitorEmojiCreate(emoji) {
        const settings = this.initializeGuild(emoji.guild.id);
        if (!settings.enabled || !settings.antiEmojiCreate) return;
        
        try {
            const auditLogs = await emoji.guild.fetchAuditLogs({
                type: AuditLogEvent.EmojiCreate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, emoji.guild.id)) return;
            
            await emoji.delete('Anti-Nuke: Unauthorized emoji creation');
            
            const violationCount = await this.trackViolation(emoji.guild, logEntry.executor, 'EMOJI_CREATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Emoji Creation Blocked')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '😀 Emoji', value: emoji.name, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(emoji.guild, embed);
            
        } catch (error) {
            console.error('Error in emoji create monitor:', error);
        }
    }

    // Monitor emoji updates
    async monitorEmojiUpdate(oldEmoji, newEmoji) {
        const settings = this.initializeGuild(newEmoji.guild.id);
        if (!settings.enabled || !settings.antiEmojiUpdate) return;
        
        try {
            const auditLogs = await newEmoji.guild.fetchAuditLogs({
                type: AuditLogEvent.EmojiUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newEmoji.guild.id)) return;
            
            await newEmoji.edit({
                name: oldEmoji.name,
                reason: 'Anti-Nuke: Reverting unauthorized emoji update'
            });
            
            const violationCount = await this.trackViolation(newEmoji.guild, logEntry.executor, 'EMOJI_UPDATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Emoji Update Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '😀 Emoji', value: newEmoji.name, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newEmoji.guild, embed);
            
        } catch (error) {
            console.error('Error in emoji update monitor:', error);
        }
    }

    // Monitor member role updates
    async monitorMemberRoleUpdate(oldMember, newMember) {
        const settings = this.initializeGuild(newMember.guild.id);
        if (!settings.enabled || !settings.antiMemberRoleUpdate) return;
        
        try {
            const auditLogs = await newMember.guild.fetchAuditLogs({
                type: AuditLogEvent.MemberRoleUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            // Skip if it's a member self-update (onboarding or member self-role assignment)
            if (logEntry.executor.id === newMember.user.id) {
                console.log(`✅ Skipping role update monitoring for ${newMember.user.username} - member self-update (onboarding)`);
                return;
            }
            
            if (this.isImmune(logEntry.executor.id, newMember.guild.id)) return;
            
            // Revert role changes
            await newMember.roles.set(oldMember.roles.cache, 'Anti-Nuke: Reverting unauthorized role update');
            
            const violationCount = await this.trackViolation(newMember.guild, logEntry.executor, 'MEMBER_ROLE_UPDATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Member Role Update Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '🎯 Target', value: `${newMember.user.username}`, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newMember.guild, embed);
            
        } catch (error) {
            console.error('Error in member role update monitor:', error);
        }
    }

    // Monitor channel permission updates
    async monitorChannelPermissionUpdate(oldChannel, newChannel) {
        if (!newChannel.guild) return;
        
        const settings = this.initializeGuild(newChannel.guild.id);
        if (!settings.enabled || !settings.antiChannelPermissionUpdate) return;
        
        try {
            // Check if permission overwrites changed
            const oldPerms = oldChannel.permissionOverwrites?.cache || new Map();
            const newPerms = newChannel.permissionOverwrites?.cache || new Map();
            
            if (oldPerms.size === newPerms.size && 
                Array.from(oldPerms.keys()).every(key => newPerms.has(key))) {
                return; // No permission changes
            }
            
            const auditLogs = await newChannel.guild.fetchAuditLogs({
                type: AuditLogEvent.ChannelOverwriteUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newChannel.guild.id)) return;
            
            // Revert permission changes
            await newChannel.permissionOverwrites.set(oldPerms, 'Anti-Nuke: Reverting unauthorized channel permission update');
            
            const violationCount = await this.trackViolation(newChannel.guild, logEntry.executor, 'CHANNEL_PERMISSION_UPDATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Channel Permission Update Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '📺 Channel', value: newChannel.toString(), inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newChannel.guild, embed);
            
        } catch (error) {
            console.error('Error in channel permission update monitor:', error);
        }
    }

    // Monitor role reorder (position changes)
    async monitorRoleReorder(oldRole, newRole) {
        const settings = this.initializeGuild(newRole.guild.id);
        if (!settings.enabled || !settings.antiRoleReorder) return;
        
        try {
            // Check if position changed
            if (oldRole.position === newRole.position) return;
            
            const auditLogs = await newRole.guild.fetchAuditLogs({
                type: AuditLogEvent.RoleUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newRole.guild.id)) return;
            
            // Revert position change
            await newRole.setPosition(oldRole.position, { relative: false, reason: 'Anti-Nuke: Reverting unauthorized role reorder' });
            
            const violationCount = await this.trackViolation(newRole.guild, logEntry.executor, 'ROLE_REORDER');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Role Reorder Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '🎭 Role', value: newRole.toString(), inline: true },
                    { name: '📊 Old Position', value: `${oldRole.position}`, inline: true },
                    { name: '📊 New Position', value: `${newRole.position}`, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newRole.guild, embed);
            
        } catch (error) {
            console.error('Error in role reorder monitor:', error);
        }
    }

    // Monitor channel reorder (position changes)
    async monitorChannelReorder(oldChannel, newChannel) {
        if (!newChannel.guild) return;
        
        const settings = this.initializeGuild(newChannel.guild.id);
        if (!settings.enabled || !settings.antiChannelReorder) return;
        
        try {
            // Check if position changed
            if (oldChannel.position === newChannel.position) return;
            
            const auditLogs = await newChannel.guild.fetchAuditLogs({
                type: AuditLogEvent.ChannelUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newChannel.guild.id)) return;
            
            // Revert position change
            await newChannel.setPosition(oldChannel.position, { relative: false, reason: 'Anti-Nuke: Reverting unauthorized channel reorder' });
            
            const violationCount = await this.trackViolation(newChannel.guild, logEntry.executor, 'CHANNEL_REORDER');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Channel Reorder Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '📺 Channel', value: newChannel.toString(), inline: true },
                    { name: '📊 Old Position', value: `${oldChannel.position}`, inline: true },
                    { name: '📊 New Position', value: `${newChannel.position}`, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newChannel.guild, embed);
            
        } catch (error) {
            console.error('Error in channel reorder monitor:', error);
        }
    }

    // Monitor channel name modifications
    async monitorChannelNameModification(oldChannel, newChannel) {
        if (!newChannel.guild) return;
        
        const settings = this.initializeGuild(newChannel.guild.id);
        if (!settings.enabled || !settings.antiChannelNameModification) return;
        
        try {
            // Check if name changed
            if (oldChannel.name === newChannel.name) return;
            
            const auditLogs = await newChannel.guild.fetchAuditLogs({
                type: AuditLogEvent.ChannelUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newChannel.guild.id)) return;
            
            // Revert name change
            await newChannel.setName(oldChannel.name, 'Anti-Nuke: Reverting unauthorized channel name modification');
            
            const violationCount = await this.trackViolation(newChannel.guild, logEntry.executor, 'CHANNEL_NAME_MODIFICATION');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Channel Name Change Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '📺 Channel', value: newChannel.toString(), inline: true },
                    { name: '📝 Old Name', value: oldChannel.name, inline: true },
                    { name: '📝 New Name', value: newChannel.name, inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newChannel.guild, embed);
            
        } catch (error) {
            console.error('Error in channel name modification monitor:', error);
        }
    }

    // Monitor role permission updates (enhanced)
    async monitorRolePermissionUpdate(oldRole, newRole) {
        const settings = this.initializeGuild(newRole.guild.id);
        if (!settings.enabled || !settings.antiRolePermissionUpdate) return;
        
        try {
            // Check if permissions changed
            if (oldRole.permissions.bitfield === newRole.permissions.bitfield) return;
            
            const auditLogs = await newRole.guild.fetchAuditLogs({
                type: AuditLogEvent.RoleUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            if (!logEntry || !logEntry.executor) return;
            
            if (this.isImmune(logEntry.executor.id, newRole.guild.id)) return;
            
            // Revert permission changes
            await newRole.setPermissions(oldRole.permissions, 'Anti-Nuke: Reverting unauthorized role permission update');
            
            const violationCount = await this.trackViolation(newRole.guild, logEntry.executor, 'ROLE_PERMISSION_UPDATE');
            
            const embed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🛡️ Anti-Nuke: Role Permission Update Blocked & Reverted')
                .addFields(
                    { name: '👤 Violator', value: `${logEntry.executor.username}`, inline: true },
                    { name: '🎭 Role', value: newRole.toString(), inline: true },
                    { name: '🚨 Violations', value: `${violationCount}/${settings.maxViolations}`, inline: true }
                )
                .setTimestamp();
            
            await this.sendSecurityLog(newRole.guild, embed);
            
        } catch (error) {
            console.error('Error in role permission update monitor:', error);
        }
    }

    // Enable all security features
    async enableAllSecurity(message) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const settings = this.initializeGuild(message.guild.id);
        
        settings.enabled = true;
        settings.antiRoleCreate = true;
        settings.antiRoleDelete = true;
        settings.antiRoleUpdate = true;
        settings.antiRolePermissionUpdate = true;
        settings.antiRoleReorder = true;
        settings.antiChannelCreate = true;
        settings.antiChannelDelete = true;
        settings.antiChannelUpdate = true;
        settings.antiChannelPermissionUpdate = true;
        settings.antiChannelReorder = true;
        settings.antiChannelNameModification = true;
        settings.antiBan = true;
        settings.antiKick = true;
        settings.antiWebhook = true;
        settings.antiBot = true;
        settings.antiServer = true;
        settings.antiEmojiDelete = true;
        settings.antiEmojiCreate = true;
        settings.antiEmojiUpdate = true;
        settings.antiMemberRoleUpdate = true;

        const activationMessage = `✅ All security features enabled\n**Status:** Full Protection Active\n**Punishment:** ${settings.punishmentType.toUpperCase()}`;

        await this.ackService.send(message, activationMessage);
        
        const logEmbed = this.createLogEmbed(message.author, activationMessage);
        await this.sendSecurityLog(message.guild, logEmbed);
    }

    // Disable all security features
    async disableAllSecurity(message) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const settings = this.initializeGuild(message.guild.id);
        
        settings.enabled = false;
        settings.antiRoleCreate = false;
        settings.antiRoleDelete = false;
        settings.antiRoleUpdate = false;
        settings.antiRolePermissionUpdate = false;
        settings.antiRoleReorder = false;
        settings.antiChannelCreate = false;
        settings.antiChannelDelete = false;
        settings.antiChannelUpdate = false;
        settings.antiChannelPermissionUpdate = false;
        settings.antiChannelReorder = false;
        settings.antiChannelNameModification = false;
        settings.antiBan = false;
        settings.antiKick = false;
        settings.antiWebhook = false;
        settings.antiBot = false;
        settings.antiServer = false;
        settings.antiEmojiDelete = false;
        settings.antiEmojiCreate = false;
        settings.antiEmojiUpdate = false;
        settings.antiMemberRoleUpdate = false;

        const deactivationMessage = `❌ All security features disabled\n**Status:** Protection Disabled\n**Warning:** Server is vulnerable to attacks`;

        await this.ackService.send(message, deactivationMessage);
        
        const logEmbed = this.createLogEmbed(message.author, deactivationMessage);
        await this.sendSecurityLog(message.guild, logEmbed);
    }

    // Show security status
    async showSecurityStatus(message) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const settings = this.initializeGuild(message.guild.id);
        const serverName = message.guild.name;
        
        let statusMessage;
        if (settings.enabled) {
            statusMessage = `✅ **${serverName}** is secured\n**Punishment:** ${settings.punishmentType.toUpperCase()}\n**Max Violations:** ${settings.maxViolations}`;
        } else {
            statusMessage = `⚠️ **${serverName}** protection disabled\n**Enable security** to protect your server`;
        }

        await this.ackService.send(message, statusMessage);
    }

    // Handle commands
    async handleCommand(message, command, args) {
        if (command === 'security') {
            const action = args[0]?.toLowerCase();
            
            if (action === 'enable' && args[1]?.toLowerCase() === 'all') {
                await this.enableAllSecurity(message);
            } else if (action === 'disable' && args[1]?.toLowerCase() === 'all') {
                await this.disableAllSecurity(message);
            } else if (action === 'status') {
                await this.showSecurityStatus(message);
            } else {
                await message.reply('❌ Usage: `security enable all` | `security disable all` | `security status`');
            }
        }
    }
}

module.exports = SecurityManager;
