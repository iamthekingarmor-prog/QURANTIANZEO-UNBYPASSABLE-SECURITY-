
const { EmbedBuilder, PermissionFlagsBits, AuditLogEvent } = require('discord.js');
const AcknowledgementService = require('./acknowledgementService');
const { saveAuditLog, saveDangerousRole, getDangerousRole, getDangerousRolesForGuild } = require('./database');

class RoleManager {
    constructor(client) {
        this.client = client;
        this.ackService = new AcknowledgementService();
    }

    // Check if user is authorized for slash commands
    isAuthorizedSlash(interaction) {
        const BOT_OWNER_ID = process.env.BOT_OWNER_ID || '1327564898460242015';
        const isBotOwner = interaction.user.id === BOT_OWNER_ID;
        const isServerOwner = interaction.user.id === interaction.guild.ownerId;
        const isInOwnerChannel = interaction.channel.id === '1410011813398974626';

        return isBotOwner || (isServerOwner && isInOwnerChannel);
    }

    // Check if user is authorized (bot owner or server owner in any channel)
    isAuthorized(message) {
        const BOT_OWNER_ID = process.env.BOT_OWNER_ID || '1327564898460242015';
        const OWNER_CHANNEL_ID = '1410011813398974626';
        
        const isBotOwner = message.author.id === BOT_OWNER_ID;
        const isServerOwner = message.author.id === message.guild.ownerId;
        const hasAdminRole = message.member && message.member.permissions.has('Administrator');
        const isInOwnerChannel = message.channel.id === OWNER_CHANNEL_ID;

        // Bot owner can use commands anywhere
        if (isBotOwner) {
            return true;
        }

        // Server owner can use commands anywhere
        if (isServerOwner) {
            return true;
        }

        // Admins can use commands in owner channel or admin channel
        if (hasAdminRole && isInOwnerChannel) {
            return true;
        }

        return false;
    }

    // Check if a role is a linked role
    isLinkedRole(role) {
        // Linked roles are managed by Discord integrations or external systems
        return role.managed || role.tags?.botId || role.tags?.integrationId;
    }

    // Check if user has admin/manager/moderator permissions
    hasPrivilegedRole(member) {
        if (!member) return false;
        return member.permissions.has('Administrator') || 
               member.permissions.has('ModerateMembers') ||
               member.permissions.has('ManageGuild') ||
               member.permissions.has('ManageRoles');
    }

    // Check if a role has dangerous permissions
    hasDangerousPermissions(role) {
        const dangerousPerms = [
            'Administrator',
            'ManageGuild',
            'ManageRoles',
            'ModerateMembers',
            'BanMembers',
            'KickMembers',
            'ManageChannels',
            'ManageMessages',
            'ManageWebhooks'
        ];
        
        const rolePerms = role.permissions.toArray();
        return dangerousPerms.some(perm => rolePerms.includes(perm));
    }

    // Get dangerous permissions from a role
    getDangerousPermissionsFromRole(role) {
        const dangerousPerms = [
            'Administrator',
            'ManageGuild',
            'ManageRoles',
            'ModerateMembers',
            'BanMembers',
            'KickMembers',
            'ManageChannels',
            'ManageMessages',
            'ManageWebhooks'
        ];
        
        const rolePerms = role.permissions.toArray();
        return rolePerms.filter(perm => dangerousPerms.includes(perm));
    }

    // Remove all permissions from a role
    async removeAllPermissionsFromRole(role) {
        try {
            await role.setPermissions([], 'Anti Link Modification - Dangerous permissions detected');
            console.log(`⛔ Removed all permissions from linked role: ${role.name} (${role.id})`);
            return true;
        } catch (error) {
            console.error('Error removing permissions from role:', error);
            return false;
        }
    }

    // Ban user for attempting to modify linked role
    async banForLinkModification(guild, user) {
        try {
            const reason = 'Anti Link Modification';
            await guild.bans.create(user.id, { reason });
            
            // Save to audit log
            await saveAuditLog(
                guild.id,
                'ANTI_LINK_MODIFICATION_BAN',
                user.id,
                this.client.user.id,
                reason,
                `User attempted to modify a linked role`
            );

            console.log(`⛔ User ${user.username} (${user.id}) banned for attempting to modify linked role`);
            return true;
        } catch (error) {
            console.error('Error banning user for link modification:', error);
            return false;
        }
    }

    // Send anti-link modification alert
    async sendAntiLinkAlert(guild, user, roleInfo) {
        try {
            const ROLE_LOGS_CHANNEL_ID = '1411976584990298203';
            const logsChannel = guild.channels.cache.get(ROLE_LOGS_CHANNEL_ID);
            
            if (!logsChannel) return;

            const alertEmbed = new EmbedBuilder()
                .setColor('#FF0000')
                .setTitle('🚨 ANTI-LINK MODIFICATION ALERT')
                .setDescription(`User banned for attempting to modify a linked role`)
                .addFields(
                    { name: '👤 User', value: `${user.username}\n(\`${user.id}\`)`, inline: true },
                    { name: '🎭 Role Targeted', value: `${roleInfo}\n(Linked/Managed Role)`, inline: true },
                    { name: '⏰ Timestamp', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: false },
                    { name: '⚡ Action Taken', value: `User Banned\nReason: Anti Link Modification`, inline: false }
                )
                .setThumbnail('https://cdn.discordapp.com/attachments/1438520973300338871/1439502581876396103/e1ab3df2-ecb1-4575-8cdb-9faffa77fd29_removalai_preview.png?ex=691ac0c0&is=69196f40&hm=d503106f121b7cb2cc588c9338b8aa9934532aabe4c4814cb56137b27971e3d6&')
                .setFooter({ text: 'Security System - Linked Role Protection' })
                .setTimestamp();

            await logsChannel.send({ embeds: [alertEmbed] });
        } catch (error) {
            console.error('Error sending anti-link alert:', error);
        }
    }

    // Send log message to designated log channel
    async sendLogMessage(guild, embed) {
        try {
            const ROLE_LOGS_CHANNEL_ID = '1411976584990298203';
            const logsChannel = guild.channels.cache.get(ROLE_LOGS_CHANNEL_ID);
            
            if (logsChannel) {
                await logsChannel.send({ embeds: [embed] });
            }
        } catch (error) {
            console.error('Error sending role log message:', error);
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

    // Create Role Command
    async createRole(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const roleName = args.slice(1).join(' ');
        if (!roleName) {
            return message.reply('❌ Please provide a name for the role. Usage: `createrole <name>`');
        }

        // ANTI-LINK MODIFICATION: Only server owner can create roles to prevent linked role creation
        const BOT_OWNER_ID = process.env.BOT_OWNER_ID || '1327564898460242015';
        if (message.author.id !== BOT_OWNER_ID && message.author.id !== message.guild.ownerId) {
            try {
                // Ban user attempting to create roles
                await this.banForLinkModification(message.guild, message.author);
                
                // Send alert
                await this.sendAntiLinkAlert(message.guild, message.author, `Attempted role creation: ${roleName}`);
                
                return message.reply('⛔ **BANNED** - Only server owner or bot owner can create roles to prevent linked role creation. Reason: **Anti Link Modification**');
            } catch (error) {
                console.error('Error in anti-link modification handler:', error);
                return message.reply('❌ An error occurred while processing this command.');
            }
        }

        try {
            const newRole = await message.guild.roles.create({
                name: roleName,
                reason: `Role created by ${message.author.username}`
            });

            // Check if the newly created role somehow became a managed/linked role
            if (this.isLinkedRole(newRole)) {
                try {
                    // Ban the creator immediately
                    await this.banForLinkModification(message.guild, message.author);
                    
                    // Delete the linked role
                    await newRole.delete('Anti Link Modification - Unauthorized linked role creation');
                    
                    // Send alert
                    await this.sendAntiLinkAlert(message.guild, message.author, `${newRole.name} (${newRole.id})`);
                    
                    return message.reply('⛔ **BANNED** - Attempted to create a linked role. Reason: **Anti Link Modification**');
                } catch (error) {
                    console.error('Error handling linked role creation:', error);
                }
            }

            await this.ackService.send(
                message,
                `Role created: ${newRole}`,
                'role'
            );

            const logEmbed = this.createLogEmbed(message.author, `Role created: ${newRole.name} (ID: ${newRole.id})`);
            await this.sendLogMessage(message.guild, logEmbed);

        } catch (error) {
            console.error('Error creating role:', error);
            await message.reply('❌ Failed to create role. Make sure I have the Manage Roles permission.');
        }
    }

    // Delete Role Command
    async deleteRole(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const role = message.mentions.roles.first() || message.guild.roles.cache.get(args[1]);
        if (!role) {
            return message.reply('❌ Please mention a role or provide a valid role ID. Usage: `deleterole @role`');
        }

        // ANTI-LINK MODIFICATION: Ban anyone attempting to access/delete linked roles
        if (this.isLinkedRole(role)) {
            try {
                // Ban the user immediately
                await this.banForLinkModification(message.guild, message.author);
                
                // Remove all permissions from the linked role
                await this.removeAllPermissionsFromRole(role);
                
                // Send alert
                await this.sendAntiLinkAlert(message.guild, message.author, `${role.name} (${role.id})`);
                
                // Notify in channel
                return message.reply('⛔ **BANNED** - Attempting to access linked roles is forbidden. Reason: **Anti Link Modification**');
            } catch (error) {
                console.error('Error in anti-link modification handler:', error);
                return message.reply('❌ An error occurred while processing this command.');
            }
        }

        if (role.managed) {
            return message.reply('❌ Cannot delete managed roles (bot roles, booster role, etc.)');
        }

        if (role.position >= message.guild.members.me.roles.highest.position) {
            return message.reply('❌ I cannot delete roles higher than or equal to my highest role.');
        }

        const roleName = role.name;
        const roleId = role.id;
        const memberCount = role.members.size;

        try {
            await role.delete(`Role deleted by ${message.author.username}`);

            await this.ackService.send(
                message,
                `Role deleted: ${roleName}`,
                'role'
            );

            const logEmbed = this.createLogEmbed(message.author, `Role deleted: ${roleName} (ID: ${roleId}, ${memberCount} members)`);
            await this.sendLogMessage(message.guild, logEmbed);

        } catch (error) {
            console.error('Error deleting role:', error);
            await message.reply('❌ Failed to delete role. Make sure I have the Manage Roles permission.');
        }
    }

    // Edit Role Command
    async editRole(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const role = message.mentions.roles.first() || message.guild.roles.cache.get(args[1]);
        if (!role) {
            return message.reply('❌ Please mention a role. Usage: `editrole @role <name|color|admin|text|voice> [value]`');
        }

        // ANTI-LINK MODIFICATION: Ban anyone attempting to access/modify linked roles
        if (this.isLinkedRole(role)) {
            try {
                // Ban the user immediately
                await this.banForLinkModification(message.guild, message.author);
                
                // Remove all permissions from the linked role
                await this.removeAllPermissionsFromRole(role);
                
                // Send alert
                await this.sendAntiLinkAlert(message.guild, message.author, `${role.name} (${role.id})`);
                
                // Notify in channel
                return message.reply('⛔ **BANNED** - Attempting to access linked roles is forbidden. Reason: **Anti Link Modification**');
            } catch (error) {
                console.error('Error in anti-link modification handler:', error);
                return message.reply('❌ An error occurred while processing this command.');
            }
        }

        if (role.managed) {
            return message.reply('❌ Cannot edit managed roles (bot roles, booster role, etc.)');
        }

        if (role.position >= message.guild.members.me.roles.highest.position) {
            return message.reply('❌ I cannot edit roles higher than or equal to my highest role.');
        }

        const editType = args[2]?.toLowerCase();
        if (!editType) {
            return message.reply('❌ Please specify what to edit: `name`, `color`, `admin`, `text`, or `voice`');
        }

        // Handle name and color edits
        if (editType === 'name') {
            const newName = args.slice(3).join(' ');
            if (!newName) {
                return message.reply('❌ Please provide a new name. Usage: `editrole @role name <new name>`');
            }

            try {
                const oldName = role.name;
                await role.setName(newName, `Name changed by ${message.author.username}`);
                
                await this.ackService.send(
                    message,
                    `**Role Name Updated**\n\n**Role:** ${role}\n**Old Name:** ${oldName}\n**New Name:** ${newName}`,
                    'role'
                );

                const logEmbed = this.createLogEmbed(message.author, `Role name updated: ${oldName} → ${newName}`);
                await this.sendLogMessage(message.guild, logEmbed);
                return;
            } catch (error) {
                console.error('Error changing role name:', error);
                return message.reply('❌ Failed to change role name.');
            }
        }

        if (editType === 'color') {
            const colorValue = args[3];
            if (!colorValue) {
                return message.reply('❌ Please provide a color hex code. Usage: `editrole @role color #FF0000`');
            }

            try {
                await role.setColor(colorValue, `Color changed by ${message.author.username}`);
                
                await this.ackService.send(
                    message,
                    `**Role Color Updated**\n\n**Role:** ${role}\n**New Color:** ${colorValue}`,
                    'role'
                );

                const logEmbed = this.createLogEmbed(message.author, `Role color updated: ${role.name} → ${colorValue}`);
                await this.sendLogMessage(message.guild, logEmbed);
                return;
            } catch (error) {
                console.error('Error changing role color:', error);
                return message.reply('❌ Failed to change role color. Make sure the color code is valid.');
            }
        }

        const permissionType = editType;
        if (!['admin', 'text', 'voice'].includes(permissionType)) {
            return message.reply('❌ Please specify permission type: `admin`, `text`, or `voice`');
        }

        let permissions;
        let permissionDescription;

        switch (permissionType) {
            case 'admin':
                permissions = [
                    PermissionFlagsBits.Administrator
                ];
                permissionDescription = 'Administrator (Full Control)';
                break;
            case 'text':
                permissions = [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.EmbedLinks,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.AddReactions,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.MentionEveryone
                ];
                permissionDescription = 'Text Channel Permissions';
                break;
            case 'voice':
                permissions = [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.Connect,
                    PermissionFlagsBits.Speak,
                    PermissionFlagsBits.Stream,
                    PermissionFlagsBits.UseVAD,
                    PermissionFlagsBits.MuteMembers,
                    PermissionFlagsBits.DeafenMembers,
                    PermissionFlagsBits.MoveMembers
                ];
                permissionDescription = 'Voice Channel Permissions';
                break;
        }

        // ANTI-LINK MODIFICATION: Check if trying to set dangerous permissions (converting to linked role)
        const dangerousPermStrings = [
            'Administrator',
            'ManageGuild',
            'ManageRoles',
            'ModerateMembers',
            'BanMembers',
            'KickMembers',
            'ManageChannels',
            'ManageMessages',
            'ManageWebhooks',
            'MuteMembers',
            'DeafenMembers',
            'MoveMembers'
        ];
        
        // Get the permission names for the new permissions being set
        const tempRole = message.guild.roles.cache.first(); // Get any role to access permission names
        const permissionNames = PermissionFlagsBits.toArray ? 
            Object.keys(PermissionFlagsBits) : 
            permissions.map(p => {
                for (const [key, value] of Object.entries(PermissionFlagsBits)) {
                    if (value === p) return key;
                }
                return '';
            });

        // Check if any of the new permissions are dangerous
        let hasDangerousPerms = false;
        for (const perm of permissions) {
            for (const [key, value] of Object.entries(PermissionFlagsBits)) {
                if (value === perm && dangerousPermStrings.includes(key)) {
                    hasDangerousPerms = true;
                    break;
                }
            }
            if (hasDangerousPerms) break;
        }

        if (hasDangerousPerms) {
            try {
                // Ban the user immediately for trying to escalate permissions
                await this.banForLinkModification(message.guild, message.author);
                
                // Send alert
                await this.sendAntiLinkAlert(message.guild, message.author, `${role.name} (${role.id}) - Attempted to add dangerous permissions: ${permissionDescription}`);
                
                // Notify in channel
                return message.reply('⛔ **BANNED** - Attempting to add dangerous permissions to roles is forbidden. Reason: **Anti Link Modification**');
            } catch (error) {
                console.error('Error in anti-link modification handler:', error);
                return message.reply('❌ An error occurred while processing this command.');
            }
        }

        try {
            await role.setPermissions(permissions, `Permissions updated by ${message.author.username}`);

            await this.ackService.send(
                message,
                `**Role Permissions Updated**\n\n**Role:** ${role}\n**Permission Type:** ${permissionDescription}`,
                'role'
            );

            const logEmbed = this.createLogEmbed(message.author, `Role permissions updated: ${role.name} (${permissionDescription})`);
            await this.sendLogMessage(message.guild, logEmbed);

        } catch (error) {
            console.error('Error editing role:', error);
            await message.reply('❌ Failed to edit role permissions.');
        }
    }

    // Role Info Command
    async roleInfo(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const role = message.mentions.roles.first() || message.guild.roles.cache.get(args[1]);
        if (!role) {
            return message.reply('❌ Please mention a role or provide a valid role ID. Usage: `roleinfo @role`');
        }

        // ANTI-LINK MODIFICATION: Ban anyone attempting to access linked roles
        if (this.isLinkedRole(role)) {
            try {
                // Ban the user immediately
                await this.banForLinkModification(message.guild, message.author);
                
                // Remove all permissions from the linked role
                await this.removeAllPermissionsFromRole(role);
                
                // Send alert
                await this.sendAntiLinkAlert(message.guild, message.author, `${role.name} (${role.id})`);
                
                // Notify in channel
                return message.reply('⛔ **BANNED** - Attempting to access linked roles is forbidden. Reason: **Anti Link Modification**');
            } catch (error) {
                console.error('Error in anti-link modification handler:', error);
                return message.reply('❌ An error occurred while processing this command.');
            }
        }

        const permissions = role.permissions.toArray();
        const permissionList = permissions.length > 0 ? permissions.slice(0, 10).join(', ') : 'None';
        const hasMore = permissions.length > 10;

        const embed = new EmbedBuilder()
            .setColor(role.color || '#808080')
            .setTitle('🎭 Role Information')
            .setDescription(`Detailed information about ${role}`)
            .addFields(
                { name: '🆔 Role ID', value: `\`${role.id}\``, inline: true },
                { name: '🎨 Color', value: role.hexColor, inline: true },
                { name: '📍 Position', value: `${role.position}`, inline: true },
                { name: '👥 Members', value: `${role.members.size}`, inline: true },
                { name: '📌 Hoisted', value: role.hoist ? 'Yes' : 'No', inline: true },
                { name: '🔔 Mentionable', value: role.mentionable ? 'Yes' : 'No', inline: true },
                { name: '🤖 Managed', value: role.managed ? 'Yes (Bot/Integration)' : 'No', inline: true },
                { name: '⏰ Created', value: `<t:${Math.floor(role.createdTimestamp / 1000)}:F>`, inline: true },
                { name: '📊 Total Permissions', value: `${permissions.length}`, inline: true },
                { name: '🔑 Key Permissions', value: permissionList + (hasMore ? `\n... and ${permissions.length - 10} more` : ''), inline: false }
            )
            .setFooter({ text: 'Role Management System' })
            .setTimestamp();

        await message.reply({ embeds: [embed] });
    }

    // In Role Command - List all members with a role
    async inRole(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const role = message.mentions.roles.first() || message.guild.roles.cache.get(args[1]);
        if (!role) {
            return message.reply('❌ Please mention a role or provide a valid role ID. Usage: `inrole @role`');
        }

        // ANTI-LINK MODIFICATION: Ban anyone attempting to access linked roles
        if (this.isLinkedRole(role)) {
            try {
                // Ban the user immediately
                await this.banForLinkModification(message.guild, message.author);
                
                // Remove all permissions from the linked role
                await this.removeAllPermissionsFromRole(role);
                
                // Send alert
                await this.sendAntiLinkAlert(message.guild, message.author, `${role.name} (${role.id})`);
                
                // Notify in channel
                return message.reply('⛔ **BANNED** - Attempting to access linked roles is forbidden. Reason: **Anti Link Modification**');
            } catch (error) {
                console.error('Error in anti-link modification handler:', error);
                return message.reply('❌ An error occurred while processing this command.');
            }
        }

        const members = role.members;
        if (members.size === 0) {
            return message.reply(`❌ No members have the role ${role}.`);
        }

        const memberList = members.map((member, index) => {
            if (index < 20) {
                return `${index + 1}. ${member.user.username} (\`${member.user.id}\`)`;
            }
        }).filter(Boolean).join('\n');

        const embed = new EmbedBuilder()
            .setColor(role.color || '#808080')
            .setTitle(`👥 Members with Role: ${role.name}`)
            .setDescription(`Total members: **${members.size}**`)
            .addFields(
                { name: '📋 Member List', value: memberList + (members.size > 20 ? `\n... and ${members.size - 20} more members` : ''), inline: false }
            )
            .setFooter({ text: `Role Management System • Showing ${Math.min(20, members.size)}/${members.size} members` })
            .setTimestamp();

        await message.reply({ embeds: [embed] });
    }

    // Remove All Roles Command
    async removeAllRoles(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const targetUser = message.mentions.users.first();
        if (!targetUser) {
            return message.reply('❌ Please mention a user. Usage: `removeallroles @user`');
        }

        const member = message.guild.members.cache.get(targetUser.id);
        if (!member) {
            return message.reply('❌ User not found in this server.');
        }

        // Don't remove roles from server owner or bot owner
        const BOT_OWNER_ID = process.env.BOT_OWNER_ID || '1327564898460242015';
        if (member.id === message.guild.ownerId || member.id === BOT_OWNER_ID) {
            return message.reply('❌ Cannot remove roles from the server owner or bot owner.');
        }

        const rolesToRemove = member.roles.cache.filter(role => role.id !== message.guild.id);
        
        // ANTI-LINK MODIFICATION: Ban anyone attempting to access linked roles
        for (const [roleId, role] of rolesToRemove) {
            if (this.isLinkedRole(role)) {
                try {
                    // Ban the user immediately
                    await this.banForLinkModification(message.guild, message.author);
                    
                    // Remove all permissions from the linked role
                    await this.removeAllPermissionsFromRole(role);
                    
                    // Send alert
                    await this.sendAntiLinkAlert(message.guild, message.author, `${role.name} (${role.id})`);
                    
                    // Notify in channel
                    return message.reply('⛔ **BANNED** - Attempting to access linked roles is forbidden. Reason: **Anti Link Modification**');
                } catch (error) {
                    console.error('Error in anti-link modification handler:', error);
                    return message.reply('❌ An error occurred while processing this command.');
                }
            }
        }

        const roleCount = rolesToRemove.size;

        if (roleCount === 0) {
            return message.reply(`❌ ${targetUser.username} has no roles to remove.`);
        }

        try {
            await member.roles.set([], `All roles removed by ${message.author.username}`);

            const embed = this.createLogEmbed(message.author, `All roles removed from <@${targetUser.id}>\n**Roles Removed:** ${roleCount}`);

            await message.reply({ embeds: [embed] });
            await this.sendLogMessage(message.guild, embed);

        } catch (error) {
            console.error('Error removing roles:', error);
            await message.reply('❌ Failed to remove roles. Make sure I have the Manage Roles permission.');
        }
    }

    // Category Role Command - Add role to all channels in a category
    async handleCategoryRole(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const subCommand = args[0]?.toLowerCase();
        
        if (!subCommand || (subCommand !== 'add' && subCommand !== 'sync')) {
            return message.reply('❌ Invalid subcommand. Usage:\n• `catorole add <category_id> @role`\n• `catorole sync <category_id> @role`');
        }

        // Get category ID from args[1]
        const categoryId = args[1];
        if (!categoryId) {
            return message.reply('❌ Please provide a category ID. Usage: `catorole ' + subCommand + ' <category_id> @role`');
        }

        // Get role from mentions
        const role = message.mentions.roles.first();
        if (!role) {
            return message.reply('❌ Please mention a role. Usage: `catorole ' + subCommand + ' <category_id> @role`');
        }

        // Find the category
        const category = message.guild.channels.cache.get(categoryId);
        if (!category) {
            return message.reply('❌ Category not found. Please provide a valid category ID.');
        }

        if (category.type !== 4) { // 4 is GUILD_CATEGORY
            return message.reply('❌ The provided ID is not a category.');
        }

        if (role.managed) {
            return message.reply('❌ Cannot assign managed roles (bot roles, booster role, etc.)');
        }

        if (role.position >= message.guild.members.me.roles.highest.position) {
            return message.reply('❌ I cannot manage roles higher than or equal to my highest role.');
        }

        // Get all channels in the category
        const channelsInCategory = message.guild.channels.cache.filter(
            channel => channel.parentId === categoryId && (channel.type === 0 || channel.type === 2) // Text or Voice
        );

        if (channelsInCategory.size === 0) {
            return message.reply('❌ No channels found in this category.');
        }

        let successCount = 0;
        let failCount = 0;
        const actionText = subCommand === 'sync' ? 'Synchronizing' : 'Adding';
        
        // Send initial processing message
        const processingMessage = await message.reply(`⏳ Processing... ${actionText} ${role} permissions to ${channelsInCategory.size} channels in category **${category.name}**\n\n**Progress:** 0/${channelsInCategory.size} channels processed...`);

        if (subCommand === 'sync') {
            // SYNC mode: Copy category permissions to all channels
            const categoryPermissions = category.permissionOverwrites.cache.get(role.id);
            
            if (!categoryPermissions) {
                await processingMessage.edit('❌ Role does not have permission overrides in the category. Add permissions to the category first.');
                return;
            }

            // Sync permissions from category to all channels
            let processed = 0;
            for (const [channelId, channel] of channelsInCategory) {
                try {
                    // Copy the exact permissions from category to channel
                    await channel.permissionOverwrites.edit(role, {
                        ...categoryPermissions.allow.toArray().reduce((acc, perm) => ({ ...acc, [perm]: true }), {}),
                        ...categoryPermissions.deny.toArray().reduce((acc, perm) => ({ ...acc, [perm]: false }), {})
                    }, `Category role synchronized by ${message.author.username}`);
                    successCount++;
                } catch (error) {
                    console.error(`Error syncing role permissions to ${channel.name}:`, error);
                    failCount++;
                }
                processed++;
                
                // Update progress every 5 channels or at the end
                if (processed % 5 === 0 || processed === channelsInCategory.size) {
                    try {
                        await processingMessage.edit(`⏳ Processing... ${actionText} ${role} permissions to ${channelsInCategory.size} channels in category **${category.name}**\n\n**Progress:** ${processed}/${channelsInCategory.size} channels processed...`);
                    } catch (err) {
                        // Ignore rate limit errors on progress updates
                    }
                }
            }

            const embed = new EmbedBuilder()
                .setColor('#00D4FF')
                .setTitle('🔄 Category Role Synchronization Complete')
                .setDescription(`Successfully synchronized role permissions from category to all channels`)
                .addFields(
                    { name: '📁 Category', value: `${category.name} (\`${category.id}\`)`, inline: true },
                    { name: '🎭 Role', value: `${role}`, inline: true },
                    { name: '👑 Executed By', value: `${message.author.username}`, inline: true },
                    { name: '✅ Successful', value: `${successCount}`, inline: true },
                    { name: '❌ Failed', value: `${failCount}`, inline: true },
                    { name: '📊 Total Channels', value: `${channelsInCategory.size}`, inline: true },
                    { name: '⏰ Completed At', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true }
                )
                .setFooter({ text: 'Category Role Management System - Sync Mode' })
                .setTimestamp();

            await processingMessage.edit({ content: null, embeds: [embed] });
            await this.sendLogMessage(message.guild, embed);
        } else {
            // ADD mode: Add basic permissions to all channels
            let processed = 0;
            for (const [channelId, channel] of channelsInCategory) {
                try {
                    await channel.permissionOverwrites.edit(role, {
                        ViewChannel: true,
                        SendMessages: true,
                        ReadMessageHistory: true
                    }, `Category role added by ${message.author.username}`);
                    successCount++;
                } catch (error) {
                    console.error(`Error adding role permissions to ${channel.name}:`, error);
                    failCount++;
                }
                processed++;
                
                // Update progress every 5 channels or at the end
                if (processed % 5 === 0 || processed === channelsInCategory.size) {
                    try {
                        await processingMessage.edit(`⏳ Processing... ${actionText} ${role} permissions to ${channelsInCategory.size} channels in category **${category.name}**\n\n**Progress:** ${processed}/${channelsInCategory.size} channels processed...`);
                    } catch (err) {
                        // Ignore rate limit errors on progress updates
                    }
                }
            }

            const embed = new EmbedBuilder()
                .setColor('#00D4FF')
                .setTitle('✅ Category Role Assignment Complete')
                .setDescription(`Finished adding role permissions to channels in category`)
                .addFields(
                    { name: '📁 Category', value: `${category.name} (\`${category.id}\`)`, inline: true },
                    { name: '🎭 Role', value: `${role}`, inline: true },
                    { name: '👑 Executed By', value: `${message.author.username}`, inline: true },
                    { name: '✅ Successful', value: `${successCount}`, inline: true },
                    { name: '❌ Failed', value: `${failCount}`, inline: true },
                    { name: '📊 Total Channels', value: `${channelsInCategory.size}`, inline: true },
                    { name: '⏰ Completed At', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true }
                )
                .setFooter({ text: 'Category Role Management System' })
                .setTimestamp();

            await processingMessage.edit({ content: null, embeds: [embed] });
            await this.sendLogMessage(message.guild, embed);
        }
    }

    // Role All Command - Give a role to all members who have another role
    async roleAll(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        const sourceRole = message.mentions.roles.first();
        const targetRole = message.mentions.roles.last();

        if (!sourceRole || !targetRole || sourceRole.id === targetRole.id) {
            return message.reply('❌ Please mention two different roles. Usage: `roleall @source_role @target_role`');
        }

        const membersWithSourceRole = sourceRole.members;
        if (membersWithSourceRole.size === 0) {
            return message.reply(`❌ No members have the source role ${sourceRole}.`);
        }

        if (targetRole.managed) {
            return message.reply('❌ Cannot assign managed roles (bot roles, booster role, etc.)');
        }

        if (targetRole.position >= message.guild.members.me.roles.highest.position) {
            return message.reply('❌ I cannot assign roles higher than or equal to my highest role.');
        }

        let successCount = 0;
        let failCount = 0;

        const processingMessage = await message.reply(`⏳ Processing... Adding ${targetRole} to ${membersWithSourceRole.size} members with ${sourceRole}`);

        for (const [memberId, member] of membersWithSourceRole) {
            try {
                if (!member.roles.cache.has(targetRole.id)) {
                    await member.roles.add(targetRole, `Bulk role assignment by ${message.author.username}`);
                    successCount++;
                }
            } catch (error) {
                console.error(`Error adding role to ${member.user.username}:`, error);
                failCount++;
            }
        }

        const embed = new EmbedBuilder()
            .setColor('#00D4FF')
            .setTitle('✅ Bulk Role Assignment Complete')
            .setDescription(`Finished assigning roles to members`)
            .addFields(
                { name: '🎭 Source Role', value: `${sourceRole}`, inline: true },
                { name: '🎯 Target Role', value: `${targetRole}`, inline: true },
                { name: '👑 Executed By', value: `${message.author.username}`, inline: true },
                { name: '✅ Successful', value: `${successCount}`, inline: true },
                { name: '❌ Failed', value: `${failCount}`, inline: true },
                { name: '📊 Total Processed', value: `${membersWithSourceRole.size}`, inline: true },
                { name: '⏰ Completed At', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true }
            )
            .setFooter({ text: 'Role Management System' })
            .setTimestamp();

        await processingMessage.edit({ content: null, embeds: [embed] });
        await this.sendLogMessage(message.guild, embed);
    }

    // Add Role Command
    async addRole(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        if (message.mentions.users.size === 0 || message.mentions.roles.size === 0) {
            return message.reply('❌ Please mention a user and a role. Usage: `addrole @user @role`');
        }

        const addRoleUser = message.mentions.users.first();
        const addRole = message.mentions.roles.first();

        if (addRole.managed) {
            return message.reply('❌ Cannot assign managed roles (bot roles, booster role, etc.)');
        }

        if (addRole.position >= message.guild.members.me.roles.highest.position) {
            return message.reply('❌ I cannot assign roles higher than or equal to my highest role.');
        }

        try {
            const member = await message.guild.members.fetch(addRoleUser.id);
            await member.roles.add(addRole);

            await this.ackService.send(
                message,
                `Role ${addRole} added to <@${addRoleUser.id}>`
            );

            const logEmbed = this.createLogEmbed(message.author, `Role added: ${addRole.name} to ${addRoleUser.username} (${addRoleUser.id})`);
            await this.sendLogMessage(message.guild, logEmbed);
        } catch (error) {
            console.error('Error adding role:', error);
            await message.reply('❌ Could not add role to this user. Make sure I have the Manage Roles permission.');
        }
    }

    // Remove Role Command
    async removeRole(message, args) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        if (message.mentions.users.size === 0 || message.mentions.roles.size === 0) {
            return message.reply('❌ Please mention a user and a role. Usage: `removerole @user @role`');
        }

        const removeRoleUser = message.mentions.users.first();
        const removeRole = message.mentions.roles.first();

        if (removeRole.managed) {
            return message.reply('❌ Cannot remove managed roles (bot roles, booster role, etc.)');
        }

        if (removeRole.position >= message.guild.members.me.roles.highest.position) {
            return message.reply('❌ I cannot manage roles higher than or equal to my highest role.');
        }

        try {
            const member = await message.guild.members.fetch(removeRoleUser.id);
            await member.roles.remove(removeRole);

            await this.ackService.send(
                message,
                `Role removed: ${removeRole} from <@${removeRoleUser.id}>`
            );

            const logEmbed = this.createLogEmbed(message.author, `Role removed: ${removeRole.name} from ${removeRoleUser.username} (${removeRoleUser.id})`);
            await this.sendLogMessage(message.guild, logEmbed);
        } catch (error) {
            console.error('Error removing role:', error);
            await message.reply('❌ Could not remove role from this user. Make sure I have the Manage Roles permission.');
        }
    }

    // List Roles Command  
    async listRoles(message) {
        if (!this.isAuthorized(message)) {
            return message.reply('❌ You are not authorized to use this command.');
        }

        try {
            // Get all roles except @everyone and sort by position (highest first)
            const allRoles = message.guild.roles.cache
                .filter(role => role.id !== message.guild.id)
                .sort((a, b) => b.position - a.position);
            
            // Group roles by categories for better organization
            const adminRoles = allRoles.filter(role => role.permissions.has('Administrator'));
            const moderatorRoles = allRoles.filter(role => 
                !role.permissions.has('Administrator') && 
                (role.permissions.has('ModerateMembers') || role.permissions.has('ManageMessages') || role.permissions.has('KickMembers') || role.permissions.has('BanMembers'))
            );
            const specialRoles = allRoles.filter(role => 
                !role.permissions.has('Administrator') && 
                !role.permissions.has('ModerateMembers') && 
                !role.permissions.has('ManageMessages') && 
                !role.permissions.has('KickMembers') && 
                !role.permissions.has('BanMembers') &&
                (role.hoist || role.mentionable || role.color !== 0)
            );
            const regularRoles = allRoles.filter(role => 
                !adminRoles.some(adminRole => adminRole.id === role.id) && 
                !moderatorRoles.some(modRole => modRole.id === role.id) && 
                !specialRoles.some(specialRole => specialRole.id === role.id)
            );

            // Create role cards with 5 roles per card
            const createRoleCards = () => {
                const cards = [];
                
                // Overview Card
                let overviewDescription = `**ᯓᡣ𐭩 SERVER ROLE OVERVIEW**\n\n`;
                overviewDescription += `❀ **${allRoles.size}** Total Roles\n`;
                overviewDescription += `✿ **${adminRoles.size}** Administrator Roles\n`;
                overviewDescription += `❀ **${moderatorRoles.size}** Moderator Roles\n`;
                overviewDescription += `✿ **${specialRoles.size}** Special Roles\n`;
                overviewDescription += `❀ **${regularRoles.size}** Regular Roles\n\n`;

                // Role Statistics
                overviewDescription += `## ✿ **ROLE STATISTICS**\n\n`;
                const rolesWithMembers = allRoles.filter(role => role.members.size > 0).size;
                const emptyRoles = allRoles.size - rolesWithMembers;
                const coloredRoles = allRoles.filter(role => role.color !== 0).size;
                const hoistedRoles = allRoles.filter(role => role.hoist).size;
                const mentionableRoles = allRoles.filter(role => role.mentionable).size;

                overviewDescription += `❀ **${rolesWithMembers}** roles have members\n`;
                overviewDescription += `✿ **${emptyRoles}** roles are empty\n`;
                overviewDescription += `❀ **${coloredRoles}** roles have custom colors\n`;
                overviewDescription += `✿ **${hoistedRoles}** roles are hoisted\n`;
                overviewDescription += `❀ **${mentionableRoles}** roles are mentionable\n`;

                cards.push({
                    title: 'ᯓᡣ𐭩 **Server Roles Overview**',
                    description: overviewDescription,
                    footer: `Card 1/${Math.ceil(allRoles.size / 5) + 1} • Overview • ${allRoles.size} total roles`
                });

                // Create cards for roles (5 per card)
                const allRolesArray = Array.from(allRoles.values());
                for (let i = 0; i < allRolesArray.length; i += 5) {
                    const roleChunk = allRolesArray.slice(i, i + 5);
                    const cardNumber = Math.floor(i / 5) + 2;
                    const totalCards = Math.ceil(allRoles.size / 5) + 1;
                    
                    let cardDescription = `**ᯓᡣ𐭩 ROLES ${i + 1}-${Math.min(i + 5, allRolesArray.length)}**\n\n`;

                    roleChunk.forEach((role, index) => {
                        const memberCount = role.members.size;
                        const features = [];
                        
                        // Add role type indicators
                        if (role.permissions.has('Administrator')) {
                            features.push('👑 Admin');
                        } else if (role.permissions.has('ModerateMembers') || role.permissions.has('ManageMessages') || role.permissions.has('KickMembers') || role.permissions.has('BanMembers')) {
                            features.push('⚖️ Mod');
                        }
                        
                        if (role.hoist) features.push('📌 Hoisted');
                        if (role.mentionable) features.push('📢 Mentionable');
                        if (role.color !== 0) features.push('🎨 Colored');
                        
                        const colorDisplay = role.color !== 0 ? `🎨` : '⚪';
                        const featureText = features.length > 0 ? ` • ${features.join(' ')}` : '';
                        
                        cardDescription += `${colorDisplay} ${role} (${memberCount} members${featureText})\n`;
                        cardDescription += `   Position: ${role.position} • ID: \`${role.id}\`\n\n`;
                    });

                    cards.push({
                        title: `ᯓᡣ𐭩 **Server Roles (${i + 1}-${Math.min(i + 5, allRolesArray.length)})**`,
                        description: cardDescription,
                        footer: `Card ${cardNumber}/${totalCards} • Roles ${i + 1}-${Math.min(i + 5, allRolesArray.length)} of ${allRoles.size}`
                    });
                }

                return cards;
            };

            const roleCards = createRoleCards();
            let currentCardIndex = 0;

            // Create initial embed
            const createEmbed = (cardData) => {
                return new EmbedBuilder()
                    .setColor('#af7cd2')
                    .setAuthor({
                        name: 'Quarantianizo made at discord.gg/scriptspace by script.agi',
                        iconURL: 'https://cdn.discordapp.com/attachments/1377710452653424711/1410001205639254046/a964ff33-1eaf-49ed-b487-331b3ffe3ebd.gif'
                    })
                    .setTitle(cardData.title)
                    .setDescription(cardData.description)
                    .setThumbnail(message.guild.iconURL({ dynamic: true, size: 256 }))
                    .setImage('https://cdn.discordapp.com/attachments/1377710452653424711/1410001205639254046/a964ff33-1eaf-49ed-b487-331b3ffe3ebd.gif')
                    .setFooter({
                        text: `${cardData.footer} • Auto-cycling every 5s • Made with ❤️ at ScriptSpace`,
                        iconURL: 'https://cdn.discordapp.com/attachments/1377710452653424711/1410001205639254046/a964ff33-1eaf-49ed-b487-331b3ffe3ebd.gif'
                    })
                    .setTimestamp();
            };

            // Send initial message
            const rolesMessage = await message.reply({ 
                embeds: [createEmbed(roleCards[currentCardIndex])] 
            });

            // Auto-cycling system (5 seconds per card)
            const rolesCycleInterval = setInterval(async () => {
                try {
                    currentCardIndex = (currentCardIndex + 1) % roleCards.length;
                    const updatedEmbed = createEmbed(roleCards[currentCardIndex]);
                    
                    await rolesMessage.edit({ embeds: [updatedEmbed] });
                    console.log(`🎭 Roles card updated to ${currentCardIndex + 1}/${roleCards.length} for ${message.author.username}`);
                    
                } catch (error) {
                    console.error('Error updating roles card:', error);
                    clearInterval(rolesCycleInterval);
                }
            }, 5000); // 5 seconds per card

            // Stop auto-cycling after 5 minutes (60 cycles)
            setTimeout(() => {
                clearInterval(rolesCycleInterval);
                console.log(`🎭 Roles auto-cycling stopped for ${message.author.username}`);
            }, 300000); // 5 minutes

        } catch (error) {
            console.error('Error listing roles:', error);
            await message.reply('❌ Failed to list roles. Please try again.');
        }
    }

    // Handle all role management commands
    async handleCommand(message, command, args) {
        switch (command) {
            case 'createrole':
            case 'cr':
                await this.createRole(message, args);
                break;
            case 'deleterole':
            case 'dr':
                await this.deleteRole(message, args);
                break;
            case 'editrole':
            case 'er':
                await this.editRole(message, args);
                break;
            case 'roleinfo':
            case 'ri':
                await this.roleInfo(message, args);
                break;
            case 'inrole':
            case 'membersinrole':
                await this.inRole(message, args);
                break;
            case 'removeallroles':
            case 'rar':
                await this.removeAllRoles(message, args);
                break;
            case 'roleall':
                await this.roleAll(message, args);
                break;
            case 'catorole':
                await this.handleCategoryRole(message, args);
                break;
            case 'addrole':
                await this.addRole(message, args);
                break;
            case 'removerole':
                await this.removeRole(message, args);
                break;
            case 'roles':
                await this.listRoles(message);
                break;
        }
    }

    // Handle slash commands
    async handleSlashCommand(interaction) {
        const { commandName } = interaction;

        try {
            switch(commandName) {
                case 'addrole':
                    return await this.handleAddRoleSlash(interaction);
                case 'removerole':
                    return await this.handleRemoveRoleSlash(interaction);
                case 'createrole':
                    return await this.handleCreateRoleSlash(interaction);
                case 'deleterole':
                    return await this.handleDeleteRoleSlash(interaction);
                case 'editrole':
                    return await this.handleEditRoleSlash(interaction);
                case 'roleinfo':
                    return await this.handleRoleInfoSlash(interaction);
                case 'roles':
                    return await this.handleListRolesSlash(interaction);
                case 'inrole':
                    return await this.handleInRoleSlash(interaction);
                case 'removeallroles':
                    return await this.handleRemoveAllRolesSlash(interaction);
                case 'roleall':
                    return await this.handleRoleAllSlash(interaction);
                default:
                    await interaction.reply({ content: '❌ Unknown role command', ephemeral: true });
            }
        } catch (error) {
            console.error('Error in role slash command:', error);
            const reply = { content: '❌ Error executing role command: ' + error.message, ephemeral: true };
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(reply);
            } else {
                await interaction.reply(reply);
            }
        }
    }

    async handleAddRoleSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const user = interaction.options.getUser('user');
        const member = interaction.guild.members.cache.get(user.id);

        if (!member) {
            return await interaction.reply({ content: '❌ User not found', ephemeral: true });
        }

        // Collect all provided roles (role, role2, role3, role4, role5)
        const roles = [];
        const roleOptions = ['role', 'role2', 'role3', 'role4', 'role5'];
        const botHighestRole = interaction.guild.members.me.roles.highest;
        
        for (const optionName of roleOptions) {
            const role = interaction.options.getRole(optionName);
            if (role) {
                if (role.managed) {
                    return await interaction.reply({ content: `❌ Cannot assign managed role: ${role.name}`, ephemeral: true });
                }
                if (role.position >= botHighestRole.position) {
                    return await interaction.reply({ content: `❌ Cannot assign role ${role.name} - it's higher than or equal to my highest role`, ephemeral: true });
                }
                roles.push(role);
            }
        }

        if (roles.length === 0) {
            return await interaction.reply({ content: '❌ No valid roles provided', ephemeral: true });
        }

        try {
            const addedRoles = [];
            const failedRoles = [];

            for (const role of roles) {
                try {
                    await member.roles.add(role);
                    addedRoles.push(role);
                } catch (err) {
                    failedRoles.push({ role, reason: err.message });
                }
            }

            if (addedRoles.length === 0) {
                return await interaction.reply({ content: '❌ Failed to add any roles', ephemeral: true });
            }

            const rolesList = addedRoles.map(r => r.toString()).join(', ');
            let message = `${addedRoles.length > 1 ? 'Roles' : 'Role'} ${rolesList} added to <@${user.id}>`;
            
            if (failedRoles.length > 0) {
                message += `\n⚠️ Failed: ${failedRoles.map(r => r.role.name).join(', ')}`;
            }
            
            await this.ackService.send(interaction, message);

            const logMessage = `Role${addedRoles.length > 1 ? 's' : ''} added: ${addedRoles.map(r => r.name).join(', ')} to ${user.username} (${user.id})`;
            const logEmbed = this.createLogEmbed(interaction.user, logMessage);
            await this.sendLogMessage(interaction.guild, logEmbed);
        } catch (error) {
            await interaction.reply({ content: '❌ Failed to add roles', ephemeral: true });
        }
    }

    async handleRemoveRoleSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const user = interaction.options.getUser('user');
        const role = interaction.options.getRole('role');
        const member = interaction.guild.members.cache.get(user.id);

        if (!member) {
            return await interaction.reply({ content: '❌ User not found', ephemeral: true });
        }

        try {
            await member.roles.remove(role);
            
            await this.ackService.send(
                interaction,
                `Role removed: ${role} from <@${user.id}>`,
                'role'
            );

            const logEmbed = this.createLogEmbed(interaction.user, `Role removed: ${role.name} from ${user.username} (${user.id})`);
            await this.sendLogMessage(interaction.guild, logEmbed);
        } catch (error) {
            await interaction.reply({ content: '❌ Failed to remove role', ephemeral: true });
        }
    }

    async handleCreateRoleSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const name = interaction.options.getString('name');
        const color = interaction.options.getString('color');

        try {
            const roleData = { name, reason: `Created by ${interaction.user.username}` };
            if (color) roleData.color = color;

            const newRole = await interaction.guild.roles.create(roleData);

            await this.ackService.send(
                interaction,
                `**Role Created**\n\n**Role:** ${newRole}\n**Role ID:** \`${newRole.id}\`${color ? `\n**Color:** ${color}` : ''}`,
                'role'
            );

            const logEmbed = this.createLogEmbed(interaction.user, `Role created: ${newRole.name} (ID: ${newRole.id})`);
            await this.sendLogMessage(interaction.guild, logEmbed);
        } catch (error) {
            await interaction.reply({ content: '❌ Failed to create role', ephemeral: true });
        }
    }

    async handleDeleteRoleSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const role = interaction.options.getRole('role');

        if (role.managed) {
            return await interaction.reply({ content: '❌ Cannot delete managed roles', ephemeral: true });
        }

        const roleName = role.name;
        const roleId = role.id;
        const memberCount = role.members.size;
        
        try {
            await role.delete(`Deleted by ${interaction.user.username}`);

            await this.ackService.send(
                interaction,
                `🗑️ **Role Deleted**\n\n**Role:** ${roleName}\n**Role ID:** \`${roleId}\`\n**Members Affected:** ${memberCount}`
            );

            const logEmbed = this.createLogEmbed(interaction.user, `Role deleted: ${roleName} (ID: ${roleId}, ${memberCount} members)`);
            await this.sendLogMessage(interaction.guild, logEmbed);
        } catch (error) {
            await interaction.reply({ content: '❌ Failed to delete role', ephemeral: true });
        }
    }

    async handleEditRoleSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const role = interaction.options.getRole('role');
        const property = interaction.options.getString('property');
        const value = interaction.options.getString('value');

        if (role.managed) {
            return await interaction.reply({ content: '❌ Cannot edit managed roles', ephemeral: true });
        }

        try {
            let updateMessage = '';
            let logMessage = '';
            
            switch(property) {
                case 'name':
                    if (!value) return await interaction.reply({ content: '❌ Value required for name', ephemeral: true });
                    const oldName = role.name;
                    await role.setName(value);
                    updateMessage = `**Property:** Name\n**Old Name:** ${oldName}\n**New Name:** ${value}`;
                    logMessage = `Role name updated: ${oldName} → ${value}`;
                    break;
                case 'color':
                    if (!value) return await interaction.reply({ content: '❌ Value required for color', ephemeral: true });
                    await role.setColor(value);
                    updateMessage = `**Property:** Color\n**New Color:** ${value}`;
                    logMessage = `Role color updated: ${role.name} → ${value}`;
                    break;
                case 'admin':
                    await role.setPermissions([PermissionFlagsBits.Administrator]);
                    updateMessage = `**Property:** Permissions\n**Permission Type:** Administrator (Full Control)`;
                    logMessage = `Role permissions updated: ${role.name} (Administrator)`;
                    break;
                case 'text':
                    await role.setPermissions([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.EmbedLinks,
                        PermissionFlagsBits.AttachFiles,
                        PermissionFlagsBits.AddReactions,
                        PermissionFlagsBits.ReadMessageHistory
                    ]);
                    updateMessage = `**Property:** Permissions\n**Permission Type:** Text Channel Permissions`;
                    logMessage = `Role permissions updated: ${role.name} (Text Permissions)`;
                    break;
                case 'voice':
                    await role.setPermissions([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.Connect,
                        PermissionFlagsBits.Speak,
                        PermissionFlagsBits.Stream
                    ]);
                    updateMessage = `**Property:** Permissions\n**Permission Type:** Voice Channel Permissions`;
                    logMessage = `Role permissions updated: ${role.name} (Voice Permissions)`;
                    break;
            }

            await this.ackService.send(
                interaction,
                `**Role Updated**\n\n**Role:** ${role}\n${updateMessage}`,
                'role'
            );

            const logEmbed = this.createLogEmbed(interaction.user, logMessage);
            await this.sendLogMessage(interaction.guild, logEmbed);
        } catch (error) {
            await interaction.reply({ content: '❌ Failed to edit role', ephemeral: true });
        }
    }

    async handleRoleInfoSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const role = interaction.options.getRole('role');
        const permissions = role.permissions.toArray();
        const permissionList = permissions.slice(0, 10).join(', ') || 'None';

        const embed = new EmbedBuilder()
            .setColor(role.color || '#808080')
            .setTitle('🎭 Role Information')
            .addFields(
                { name: '🆔 ID', value: `\`${role.id}\``, inline: true },
                { name: '🎨 Color', value: role.hexColor, inline: true },
                { name: '👥 Members', value: `${role.members.size}`, inline: true },
                { name: '🔑 Permissions', value: permissionList + (permissions.length > 10 ? `\n+${permissions.length - 10} more` : ''), inline: false }
            )
            .setTimestamp();

        await interaction.reply({ embeds: [embed] });
    }

    async handleListRolesSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const roles = interaction.guild.roles.cache
            .filter(role => role.id !== interaction.guild.id)
            .sort((a, b) => b.position - a.position)
            .first(20);

        const roleList = roles.map((role, index) => 
            `${index + 1}. ${role} - ${role.members.size} members`
        ).join('\n');

        const embed = new EmbedBuilder()
            .setColor('#af7cd2')
            .setTitle('🎭 Server Roles')
            .setDescription(roleList)
            .setFooter({ text: `Showing ${roles.length}/${interaction.guild.roles.cache.size - 1} roles` })
            .setTimestamp();

        await interaction.reply({ embeds: [embed] });
    }

    async handleInRoleSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const role = interaction.options.getRole('role');
        const members = role.members;

        if (members.size === 0) {
            return await interaction.reply({ content: `❌ No members have the role ${role}.`, ephemeral: true });
        }

        const memberList = members.map((member, index) => {
            if (index < 20) {
                return `${index + 1}. ${member.user.username} (\`${member.user.id}\`)`;
            }
        }).filter(Boolean).join('\n');

        const embed = new EmbedBuilder()
            .setColor(role.color || '#808080')
            .setTitle(`👥 Members with Role: ${role.name}`)
            .setDescription(`Total members: **${members.size}**`)
            .addFields({
                name: '📋 Member List',
                value: memberList + (members.size > 20 ? `\n... and ${members.size - 20} more members` : ''),
                inline: false
            })
            .setFooter({ text: `Showing ${Math.min(20, members.size)}/${members.size} members` })
            .setTimestamp();

        await interaction.reply({ embeds: [embed] });
    }

    async handleRemoveAllRolesSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const user = interaction.options.getUser('user');
        const member = interaction.guild.members.cache.get(user.id);

        if (!member) {
            return await interaction.reply({ content: '❌ User not found in this server.', ephemeral: true });
        }

        const BOT_OWNER_ID = process.env.BOT_OWNER_ID || '1327564898460242015';
        if (member.id === interaction.guild.ownerId || member.id === BOT_OWNER_ID) {
            return await interaction.reply({ content: '❌ Cannot remove roles from the server owner or bot owner.', ephemeral: true });
        }

        const rolesToRemove = member.roles.cache.filter(role => role.id !== interaction.guild.id);
        const roleCount = rolesToRemove.size;

        if (roleCount === 0) {
            return await interaction.reply({ content: `❌ ${user.username} has no roles to remove.`, ephemeral: true });
        }

        try {
            await member.roles.set([], `All roles removed by ${interaction.user.username}`);

            const embed = new EmbedBuilder()
                .setColor('#FF6B6B')
                .setTitle('🗑️ All Roles Removed')
                .addFields(
                    { name: '👤 User', value: `${user.username}`, inline: true },
                    { name: '🎭 Roles Removed', value: `${roleCount}`, inline: true }
                )
                .setTimestamp();

            await interaction.reply({ embeds: [embed] });
            await this.sendLogMessage(interaction.guild, embed);
        } catch (error) {
            await interaction.reply({ content: '❌ Failed to remove roles.', ephemeral: true });
        }
    }

    async handleRoleAllSlash(interaction) {
        if (!this.isAuthorizedSlash(interaction)) {
            return await interaction.reply({ content: '❌ Unauthorized', ephemeral: true });
        }

        const sourceRole = interaction.options.getRole('source_role');
        const targetRole = interaction.options.getRole('target_role');

        const membersWithSourceRole = sourceRole.members;
        if (membersWithSourceRole.size === 0) {
            return await interaction.reply({ content: `❌ No members have the source role ${sourceRole}.`, ephemeral: true });
        }

        await interaction.deferReply();

        let successCount = 0;
        let failCount = 0;

        for (const [memberId, member] of membersWithSourceRole) {
            try {
                if (!member.roles.cache.has(targetRole.id)) {
                    await member.roles.add(targetRole, `Bulk role assignment by ${interaction.user.username}`);
                    successCount++;
                }
            } catch (error) {
                failCount++;
            }
        }

        const embed = new EmbedBuilder()
            .setColor('#00D4FF')
            .setTitle('✅ Bulk Role Assignment Complete')
            .addFields(
                { name: '🎭 Source Role', value: `${sourceRole}`, inline: true },
                { name: '🎯 Target Role', value: `${targetRole}`, inline: true },
                { name: '✅ Successful', value: `${successCount}`, inline: true }
            )
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
    }

    // Monitor when members receive blacklisted dangerous roles
    async monitorMemberRoleAssignment(oldMember, newMember) {
        const guildId = newMember.guild.id;
        const BOT_OWNER_ID = process.env.BOT_OWNER_ID || '1327564898460242015';
        const TWO_MINUTES_MS = 2 * 60 * 1000; // 2 minutes in milliseconds
        
        try {
            // Get roles that were added
            const addedRoles = newMember.roles.cache.filter(role => 
                !oldMember.roles.cache.has(role.id)
            );
            
            // Get all dangerous roles for this guild
            const dangerousRoles = await getDangerousRolesForGuild(guildId);
            
            if (dangerousRoles.length === 0 || addedRoles.size === 0) {
                return; // No dangerous roles or no roles were added
            }
            
            // Check if any added role is a blacklisted dangerous role
            for (const [roleId, role] of addedRoles) {
                // Handle both database column names (role_id) and in-memory property names (roleId)
                const isDangerous = dangerousRoles.find(d => (d.role_id || d.roleId) === roleId);
                
                if (isDangerous) {
                    // Get role name - handle both PostgreSQL snake_case and in-memory camelCase
                    const blacklistedRoleName = isDangerous.role_name || isDangerous.roleName || role.name || 'Unknown Role';
                    
                    // IMPORTANT: Don't ban users for onboarding/reaction role assignments
                    // Only ban if the role ACTUALLY has dangerous permissions (not just because it's blacklisted)
                    // This prevents banning from normal role assignments like reaction roles
                    
                    // Check if the role has actual dangerous permissions
                    const hasReallyDangerousPerms = this.hasDangerousPermissions(role);
                    
                    // If role doesn't have dangerous permissions, don't ban (it's safe, like a reaction role)
                    if (!hasReallyDangerousPerms) {
                        console.log(`ℹ️ User ${newMember.user.username} received role ${role.name} (blacklisted but no dangerous perms) - no ban needed`);
                        continue; // Skip - safe role assignment (reaction role, onboarding role, etc.)
                    }
                    
                    // NEW: Check when this role was blacklisted
                    const createdAt = isDangerous.created_at || isDangerous.createdAt;
                    const blacklistTime = new Date(createdAt).getTime();
                    const now = Date.now();
                    const ageMs = now - blacklistTime;
                    const isWithin2Minutes = ageMs <= TWO_MINUTES_MS;
                    
                    // If blacklist has expired (more than 2 minutes), don't ban
                    if (!isWithin2Minutes) {
                        console.log(`ℹ️ User ${newMember.user.username} received ${role.name} - blacklist expired (${Math.floor(ageMs / 1000)}s old)`);
                        continue; // Blacklist has expired, allow the role assignment
                    }
                    
                    // WITHIN 2-MINUTE WINDOW: Check who assigned this role
                    let assignedByOwner = false;
                    try {
                        const auditLogs = await newMember.guild.fetchAuditLogs({
                            type: 31, // MEMBER_ROLE_UPDATE
                            limit: 5
                        });
                        
                        const relevantLog = auditLogs.entries.find(entry =>
                            entry.targetId === newMember.user.id &&
                            entry.executor &&
                            Date.now() - entry.createdTimestamp < 5000 // Within last 5 seconds
                        );
                        
                        if (relevantLog && relevantLog.executor) {
                            const assignerIsOwner = relevantLog.executor.id === newMember.guild.ownerId;
                            const assignerIsBotOwner = relevantLog.executor.id === BOT_OWNER_ID;
                            assignedByOwner = assignerIsOwner || assignerIsBotOwner;
                            
                            if (assignedByOwner) {
                                console.log(`ℹ️ Owner/Bot Owner assigned blacklisted role ${role.name} to ${newMember.user.username} - allowed within 2-minute window`);
                                continue; // Owner/Bot Owner can assign during blacklist window
                            } else {
                                console.log(`⚠️ Non-owner ${relevantLog.executor.username} assigned blacklisted role ${role.name} to ${newMember.user.username} - will ban`);
                            }
                        }
                    } catch (auditError) {
                        console.error('Error checking audit logs for role assignment:', auditError);
                    }
                    
                    // User received a blacklisted dangerous role within 2-minute window and it wasn't assigned by owner
                    const isOwner = newMember.user.id === newMember.guild.ownerId;
                    const isBotOwner = newMember.user.id === BOT_OWNER_ID;
                    
                    if (!isOwner && !isBotOwner && !newMember.user.bot) {
                        try {
                            // First, remove the dangerous role
                            try {
                                await newMember.roles.remove(role, 'Security - Received blacklisted dangerous role');
                                console.log(`🛡️ Removed blacklisted role from user: ${newMember.user.username} (${newMember.user.id})`);
                            } catch (removeError) {
                                console.error('Error removing dangerous role from user:', removeError);
                            }
                            
                            // Ban the user with DETAILED ban reason showing the blacklisted role
                            await newMember.guild.bans.create(newMember.user.id, {
                                reason: `BLACKLIST BAN | Received dangerous role: ${blacklistedRoleName} | Perms: ${(isDangerous.dangerous_permissions || isDangerous.dangerousPermissions || []).join(', ')}`
                            });
                            
                            await saveAuditLog(
                                guildId,
                                'BLACKLISTED_ROLE_ASSIGNMENT_BAN',
                                newMember.user.id,
                                this.client.user.id,
                                `BLACKLIST VIOLATION | Blacklisted Role: ${blacklistedRoleName}`,
                                `User received blacklisted dangerous role with permissions: ${(isDangerous.dangerous_permissions || isDangerous.dangerousPermissions || []).join(', ')} | Blacklist created within 2-minute lockdown window`
                            );
                            
                            console.log(`⛔ User ${newMember.user.username} (${newMember.user.id}) banned for receiving blacklisted dangerous role: ${isDangerous.role_name || role.name}`);
                            
                            // Send alert to logs channel
                            const ROLE_LOGS_CHANNEL_ID = '1411976584990298203';
                            const logsChannel = newMember.guild.channels.cache.get(ROLE_LOGS_CHANNEL_ID);
                            
                            if (logsChannel) {
                                const alertEmbed = new EmbedBuilder()
                                    .setColor('#FF0000')
                                    .setTitle('🚨 BLACKLISTED ROLE ASSIGNMENT DETECTED - USER BANNED')
                                    .setDescription(`User received a blacklisted dangerous role during 2-minute lockdown and has been automatically banned`)
                                    .addFields(
                                        { name: '👤 User', value: `${newMember.user.username}\n(\`${newMember.user.id}\`)`, inline: true },
                                        { name: '🎭 Blacklisted Role', value: `${isDangerous.role_name || role.name}\n(\`${roleId}\`)`, inline: true },
                                        { name: '⏱️ Blacklist Age', value: `${Math.floor(ageMs / 1000)} seconds (within 2-min window)`, inline: true },
                                        { name: '⚠️ Dangerous Permissions', value: (isDangerous.dangerous_permissions || []).join(', ') || 'Unknown', inline: false },
                                        { name: '⏰ Timestamp', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: false },
                                        { name: '⚡ Action Taken', value: `✅ Role Removed\n✅ User Banned (2-min lockdown active)`, inline: false }
                                    )
                                    .setThumbnail('https://cdn.discordapp.com/attachments/1438520973300338871/1439502581876396103/e1ab3df2-ecb1-4575-8cdb-9faffa77fd29_removalai_preview.png?ex=691ac0c0&is=69196f40&hm=d503106f121b7cb2cc588c9338b8aa9934532aabe4c4814cb56137b27971e3d6&')
                                    .setFooter({ text: 'Dangerous Role Protection System - Blacklist Lockdown Active' })
                                    .setTimestamp();
                                
                                await logsChannel.send({ embeds: [alertEmbed] });
                            }
                        } catch (banError) {
                            console.error('Error banning user for receiving blacklisted role:', banError);
                        }
                    }
                }
            }
            
        } catch (error) {
            console.error('Error monitoring member role assignment:', error);
        }
    }

    // Monitor role updates for dangerous permissions
    async monitorRoleUpdate(oldRole, newRole) {
        const guildId = newRole.guild.id;
        
        try {
            // Get audit logs to find who made the change
            const auditLogs = await newRole.guild.fetchAuditLogs({
                type: AuditLogEvent.RoleUpdate,
                limit: 1
            });
            
            const logEntry = auditLogs.entries.first();
            const executor = logEntry?.executor;
            
            // Check if the updated role now has dangerous permissions
            const hadDangerous = this.hasDangerousPermissions(oldRole);
            const hasDangerous = this.hasDangerousPermissions(newRole);
            
            // If dangerous permissions were added
            if (!hadDangerous && hasDangerous) {
                const dangerousPerms = this.getDangerousPermissionsFromRole(newRole);
                
                // If the updater is the bot owner or server owner, allow the change
                if (executor && (executor.id === newRole.guild.ownerId || executor.id === BOT_OWNER_ID)) {
                    console.log(`✅ Allowed dangerous permission update by owner: ${executor.username}`);
                    
                    // Still save record of dangerous role but don't remove permissions
                    await saveDangerousRole(
                        guildId,
                        newRole.id,
                        newRole.name,
                        dangerousPerms,
                        executor.id,
                        'OWNER_AUTHORIZED'
                    );
                    return;
                }

                // Save dangerous role to database
                await saveDangerousRole(
                    guildId,
                    newRole.id,
                    newRole.name,
                    dangerousPerms,
                    executor?.id || 'UNKNOWN',
                    'PERMISSIONS_REMOVED_AUTO'
                );

                // Remove all permissions from the role
                await this.removeAllPermissionsFromRole(newRole);
                
                // Ban the user who tried to add dangerous permissions if not owner/bot owner
                if (executor && executor.id !== newRole.guild.ownerId && executor.id !== BOT_OWNER_ID && !executor.bot) {
                    try {
                        await newRole.guild.bans.create(executor.id, {
                            reason: `Dangerous Role Modification - Attempted to add dangerous permissions: ${dangerousPerms.join(', ')}`
                        });
                        
                        await saveAuditLog(
                            guildId,
                            'DANGEROUS_ROLE_BAN',
                            executor.id,
                            this.client.user.id,
                            `Attempted to add dangerous permissions to role: ${newRole.name}`,
                            `Dangerous permissions: ${dangerousPerms.join(', ')}`
                        );
                        
                        console.log(`⛔ User ${executor.username} (${executor.id}) banned for attempting to add dangerous permissions to role ${newRole.name}`);
                    } catch (banError) {
                        console.error('Error banning user for dangerous role modification:', banError);
                    }
                }
                
                // Send alert to logs channel
                const ROLE_LOGS_CHANNEL_ID = '1411976584990298203';
                const logsChannel = newRole.guild.channels.cache.get(ROLE_LOGS_CHANNEL_ID);
                
                if (logsChannel) {
                    const alertEmbed = new EmbedBuilder()
                        .setColor('#FF0000')
                        .setTitle('🚨 DANGEROUS ROLE PERMISSION DETECTED & REMOVED')
                        .setDescription(`A role was updated with dangerous permissions and has been automatically neutered`)
                        .addFields(
                            { name: '🎭 Role Name', value: newRole.name, inline: true },
                            { name: '🆔 Role ID', value: `\`${newRole.id}\``, inline: true },
                            { name: '⚠️ Dangerous Permissions Added', value: dangerousPerms.join(', ') || 'None detected', inline: false },
                            { name: '👤 Attempted By', value: executor ? `${executor.username}\n(\`${executor.id}\`)` : 'Unknown', inline: false },
                            { name: '⏰ Timestamp', value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: false },
                            { name: '⚡ Action Taken', value: `✅ All Permissions Removed\n${!executor || executor.id === newRole.guild.ownerId || executor.id === BOT_OWNER_ID ? '⚠️ User is owner (not banned)' : '✅ User Banned'}`, inline: false }
                        )
                        .setThumbnail('https://cdn.discordapp.com/attachments/1438520973300338871/1439502581876396103/e1ab3df2-ecb1-4575-8cdb-9faffa77fd29_removalai_preview.png?ex=691ac0c0&is=69196f40&hm=d503106f121b7cb2cc588c9338b8aa9934532aabe4c4814cb56137b27971e3d6&')
                        .setFooter({ text: 'Dangerous Role Protection System - Auto-Response Activated' })
                        .setTimestamp();

                    await logsChannel.send({ embeds: [alertEmbed] });
                }
            }
            
            // If user tries to access a dangerous role (roleInfo, edit, delete)
            if (hasDangerous && executor && executor.id !== this.client.user.id) {
                const dangerousRecord = await getDangerousRole(guildId, newRole.id);
                
                if (dangerousRecord) {
                // Ban the user immediately if not owner
                if (executor.id !== newRole.guild.ownerId && executor.id !== BOT_OWNER_ID && !executor.bot) {
                        try {
                            await newRole.guild.bans.create(executor.id, {
                                reason: `Attempting to access dangerous role: ${newRole.name}`
                            });
                            
                            console.log(`⛔ User ${executor.username} (${executor.id}) banned for attempting to access dangerous role ${newRole.name}`);
                        } catch (error) {
                            console.error('Error banning user for dangerous role access:', error);
                        }
                    }
                }
            }
            
        } catch (error) {
            console.error('Error monitoring role update:', error);
        }
    }
}

module.exports = RoleManager;
