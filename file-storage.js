

const fs = require('fs');
const readline = require('readline');
const path = require('path');

// Helper to ensure directory exists
const ensureDir = async (dirPath) => {
    try {
        await fs.promises.access(dirPath);
    } catch {
        await fs.promises.mkdir(dirPath, { recursive: true });
    }
};

class FileStorage {
    constructor() {
        this.dataDir = './data';
        this.messagesFile = path.join(this.dataDir, 'messages.jsonl'); // Use .jsonl for JSON Lines
        this.configFile = path.join(this.dataDir, 'config.json');
        this.groupsFile = path.join(this.dataDir, 'groups.json');
        this.errorsFile = path.join(this.dataDir, 'errors.jsonl'); // Use .jsonl for errors
        
        this.initializeFiles();
    }

    async initializeFiles() {
        return new Promise(async (resolve, reject) => {
            try {
                await ensureDir(this.dataDir);

                const files = [
                    { path: this.messagesFile, default: '' },
                    { path: this.configFile, default: '{}' },
                    { path: this.groupsFile, default: '[]' },
                    { path: this.errorsFile, default: '' }
                ];

                for (const file of files) {
                    try {
                        await fs.promises.access(file.path);
                    } catch {
                        await fs.promises.writeFile(file.path, file.default);
                        console.log(`📄 Created ${path.basename(file.path)}`);
                    }
                }
                resolve();
            } catch (error) {
                console.error('❌ Error initializing storage files:', error);
                reject(error);
            }
        });
    }

    // Config and Groups still use standard JSON as they are small files
    async readJsonFile(filePath, defaultValue = {}) {
        try {
            const data = await fs.promises.readFile(filePath, 'utf8');
            return JSON.parse(data);
        } catch {
            return defaultValue;
        }
    }

    async writeJsonFile(filePath, data) {
        await fs.promises.writeFile(filePath, JSON.stringify(data, null, 2));
    }

    // Optimized to append messages line by line
    async saveMessage(message) {
        try {
            const newMessage = {
                id: Date.now(),
                whatsapp_message_id: message.whatsapp_message_id,
                content: message.content,
                author: message.author,
                group_name: message.group_name,
                group_id: message.group_id,
                status: message.status || 'received',
                timestamp: new Date().toISOString(),
                created_at: new Date().toISOString()
            };

            const line = JSON.stringify(newMessage) + '\n';
            await fs.promises.appendFile(this.messagesFile, line);
            
            console.log('✅ Message saved to database successfully');
            return newMessage;
        } catch (error) {
            console.error('❌ Error saving message:', error);
            throw error;
        }
    }

    // This function is now more complex due to line-by-line reading and is less efficient.
    // It should be used sparingly. A proper database would be better for this.
    async updateMessageStatus(id, status, errorMessage) {
        const tempFile = this.messagesFile + '.tmp';
        const fileStream = fs.createReadStream(this.messagesFile);
        const writeStream = fs.createWriteStream(tempFile);
        const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

        let updated = false;
        for await (const line of rl) {
            try {
                let msg = JSON.parse(line);
                if (msg.id === id) {
                    msg.status = status;
                    if (errorMessage) msg.error = errorMessage;
                    msg.updated_at = new Date().toISOString();
                    updated = true;
                }
                writeStream.write(JSON.stringify(msg) + '\n');
            } catch {
                // write invalid lines back
                writeStream.write(line + '\n');
            }
        }
        
        writeStream.end();

        await new Promise((resolve, reject) => {
            writeStream.on('finish', resolve);
            writeStream.on('error', reject);
        });

        await fs.promises.rename(tempFile, this.messagesFile);
        if(updated) console.log(`📝 Updated message ${id} status to ${status}`);
    }

    // Optimized to stream messages
    async getMessages(limit = 100) {
        return new Promise((resolve, reject) => {
            const messages = [];
            const fileStream = fs.createReadStream(this.messagesFile);
            const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

            rl.on('line', (line) => {
                try {
                    messages.unshift(JSON.parse(line)); // Add to the beginning to maintain reverse chronological order
                    if (messages.length > limit) {
                        messages.pop(); // Remove from the end if we exceed the limit
                    }
                } catch (e) {
                    console.error("Could not parse line", e);
                }
            });

            rl.on('close', () => {
                resolve(messages);
            });

            rl.on('error', (err) => {
                console.error('❌ Error retrieving messages:', err);
                reject(err);
            });
        });
    }
    
    // This is inefficient, requires full scan.
    async getMessageByWhatsappId(whatsappMessageId) {
        const fileStream = fs.createReadStream(this.messagesFile);
        const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

        for await (const line of rl) {
            try {
                const msg = JSON.parse(line);
                if (msg.whatsapp_message_id === whatsappMessageId) {
                    return msg;
                }
            } catch {}
        }
        return null;
    }

    async setBotConfig(key, value) {
        const config = await this.readJsonFile(this.configFile, {});
        config[key] = value;
        await this.writeJsonFile(this.configFile, config);
    }

    async getBotConfig(key) {
        const config = await this.readJsonFile(this.configFile, {});
        return config[key];
    }

    async addWhatsappGroup(group) {
        const groups = await this.readJsonFile(this.groupsFile, []);
        const existingGroup = groups.find(g => g.group_id === group.group_id);
        if (existingGroup) {
            Object.assign(existingGroup, group, {updated_at: new Date().toISOString()});
        } else {
            groups.push({ ...group, id: Date.now(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        }
        await this.writeJsonFile(this.groupsFile, groups);
    }

    async getActiveGroups() {
        const groups = await this.readJsonFile(this.groupsFile, []);
        return groups.filter(group => group.is_active);
    }

    async toggleGroupStatus(groupId, isActive) {
        const groups = await this.readJsonFile(this.groupsFile, []);
        const group = groups.find(g => g.group_id === groupId);
        if (group) {
            group.is_active = isActive;
            group.updated_at = new Date().toISOString();
            await this.writeJsonFile(this.groupsFile, groups);
        }
    }

    async logError(error) {
        const errorLog = {
            id: Date.now(),
            message: error.message || String(error),
            stack: error.stack || '',
            context: error.context || '',
            timestamp: new Date().toISOString()
        };
        const line = JSON.stringify(errorLog) + '\n';
        await fs.promises.appendFile(this.errorsFile, line);
    }

    async getRecentErrors(limit = 50) {
         return new Promise((resolve, reject) => {
            const errors = [];
            const fileStream = fs.createReadStream(this.errorsFile);
            const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

            rl.on('line', (line) => {
                try {
                    errors.unshift(JSON.parse(line));
                    if (errors.length > limit) {
                        errors.pop();
                    }
                } catch {}
            });

            rl.on('close', () => resolve(errors));
            rl.on('error', (err) => reject(err));
        });
    }
}

module.exports = { FileStorage };
